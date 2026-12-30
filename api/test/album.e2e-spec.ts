import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import { addDays, toDate, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, JPEG_BYTES, loginAsAdmin, loginVerified, objectExists, putObjectDirect, putToStorage, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Photo = { id: string; uploaderId: string; uploaderName: string | null; mine: boolean; url: string; createdAt: string };
type Album = { ended: boolean; opensOn: string; canUpload: boolean; myCount: number; max: number; photos: Photo[] };

const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';

describe('Trip album (e2e)', () => {
  let ctx: TestContext;
  let baseUrl: string;
  let route: { sourceCityId: number; destCityId: number };
  const open: Socket[] = [];
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.app.listen(0);
    baseUrl = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterEach(() => open.splice(0).forEach((socket) => socket.close()));
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    await ctx.settle();
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
    ctx.pushes.length = 0;
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const user = (gender: 'MALE' | 'FEMALE' = 'FEMALE', name = 'Asha') => loginVerified(ctx, { gender, name });
  const postTrip = async (who: Session) =>
    (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;
  // The API refuses past dates, so a trip that has started is set up directly.
  const setStart = (tripIds: string[], date: string) => ctx.prisma.trip.updateMany({ where: { id: { in: tripIds } }, data: { dateFrom: toDate(date) } });

  // Photos open on the trip start date, so these helpers start the trip today unless asked otherwise.
  const match = async (startsOn = day(0)) => {
    const a = await user('FEMALE', 'Asha');
    const b = await user('MALE', 'Bala');
    const [tripA, tripB] = [await postTrip(a), await postTrip(b)];
    await api(a).post(`/trips/${tripA}/swipes`).send({ targetTripId: tripB, action: 'LIKE' }).expect(201);
    const requestId = (await api(b).post(`/trips/${tripB}/swipes`).send({ targetTripId: tripA, action: 'LIKE' }).expect(201)).body.requestId as string;
    await setStart([tripA, tripB], startsOn);
    return { a, b, requestId, base: `/requests/${requestId}/album` };
  };

  const group = async (startsOn = day(0)) => {
    const host = await user('FEMALE', 'Hema');
    const tripId = await postTrip(host);
    await api(host).post(`/trips/${tripId}/group`).expect(204);
    const join = async (gender: 'MALE' | 'FEMALE', name: string) => {
      const who = await user(gender, name);
      await api(who).post(`/trips/${await postTrip(who)}/join-requests`).send({ targetTripId: tripId }).expect(201);
      await api(host).post(`/groups/${tripId}/requests/${who.user.id}/approve`).expect(204);
      return who;
    };
    const m1 = await join('FEMALE', 'Mira');
    const m2 = await join('MALE', 'Manu');
    await setStart([tripId], startsOn);
    return { host, m1, m2, tripId, base: `/groups/${tripId}/album` };
  };

  // What the browser does: ask for an upload link, PUT the bytes, return the key.
  const upload = async (who: Session, base: string) => {
    const res = await api(who).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: JPEG_BYTES.length }).expect(200);
    expect((await putToStorage(res.body.uploadUrl, 'image/jpeg', JPEG_BYTES)).status).toBe(200);
    return res.body.key as string;
  };
  const confirm = (who: Session, base: string, key: string) => api(who).post(`${base}/photos`).send({ key });
  const addPhoto = async (who: Session, base: string) => (await confirm(who, base, await upload(who, base)).expect(201)).body as Photo;
  const album = async (who: Session, base: string) => (await api(who).get(base).expect(200)).body as Album;
  const idsOf = (a: Album) => a.photos.map((p) => p.id).sort();
  // Fills an album with rows that have no file, to reach the limit without 30 uploads.
  const fill = (who: Session, scope: { requestId: string } | { tripId: string }, count: number, from = 0) =>
    ctx.prisma.albumPhoto.createMany({
      data: Array.from({ length: count }, (_, i) => ({ ...scope, uploaderId: who.user.id, key: `albums/${who.user.id}/filler-${from + i}.jpg`, etag: '"x"' })),
    });

  const connect = async (who: Session) => {
    const socket = io(`${baseUrl}/chat`, { auth: { token: who.accessToken }, transports: ['websocket'], reconnection: false });
    open.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    const events: { event: string; payload: unknown }[] = [];
    socket.onAny((event, payload) => events.push({ event, payload }));
    return events;
  };
  const wait = () => new Promise((resolve) => setTimeout(resolve, 300));

  describe.each([
    ['a match', async () => { const m = await match(); return { first: m.a, second: m.b, outsider: await user('FEMALE', 'Nobody'), base: m.base, scope: { requestId: m.requestId } }; }],
    ['a group', async () => { const g = await group(); return { first: g.host, second: g.m1, outsider: await user('FEMALE', 'Nobody'), base: g.base, scope: { tripId: g.tripId } }; }],
  ])('in %s', (_name, make) => {
    it('starts empty, then shows each photo to both people with a link, the owner flag and the name', async () => {
      const { first, second, base } = await make();
      expect(await album(first, base)).toEqual({ ended: false, opensOn: day(0), canUpload: true, myCount: 0, max: 30, photos: [] });

      const photo = await addPhoto(first, base);
      expect(photo).toMatchObject({ uploaderId: first.user.id, uploaderName: expect.any(String), mine: true });

      const mine = await album(first, base);
      const theirs = await album(second, base);
      expect(mine).toMatchObject({ myCount: 1, canUpload: true, photos: [{ id: photo.id, mine: true, url: expect.stringContaining('albums/') }] });
      expect(theirs).toMatchObject({ myCount: 0, photos: [{ id: photo.id, uploaderId: first.user.id, mine: false, url: expect.stringContaining('albums/') }] });
      const row = await ctx.prisma.albumPhoto.findUniqueOrThrow({ where: { id: photo.id } });
      expect(row.key).toMatch(new RegExp(`^albums/${first.user.id}/[0-9a-f-]{36}\\.jpg$`));
      expect(row.etag).toEqual(expect.any(String));
    });

    it('answers 404 to someone outside, for every call', async () => {
      const { first, outsider, base } = await make();
      const photo = await addPhoto(first, base);
      await api(outsider).get(base).expect(404);
      await api(outsider).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: 10 }).expect(404);
      await confirm(outsider, base, await upload(first, base)).expect(404);
      await api(outsider).delete(`${base}/photos/${photo.id}`).expect(404);
      await api(outsider).post(`${base}/photos/${photo.id}/report`).send({ reason: 'SPAM' }).expect(404);
    });

    it('needs login, and rejects a bad body', async () => {
      const { first, base } = await make();
      await ctx.http().get(base).expect(401);
      await api(first).post(`${base}/upload-url`).send({ contentType: 'image/gif', contentLength: 10 }).expect(400);
      await api(first).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: 5 * 1024 * 1024 + 1 }).expect(400);
      await api(first).post(`${base}/photos`).send({}).expect(400);
    });

    it('refuses a key that is not the sender’s own album upload (400), and a key with no file (400)', async () => {
      const { first, second, base } = await make();
      const othersKey = await upload(second, base);
      await confirm(first, base, othersKey).expect(400);
      await confirm(first, base, `photos/${first.user.id}/${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}.jpg`).expect(400);
      await confirm(first, base, '../albums/x.jpg').expect(400);
      await confirm(first, base, `albums/${first.user.id}/${NO_SUCH_ID}.jpg`).expect(400);
      expect(await ctx.prisma.albumPhoto.count()).toBe(0);
    });

    it('refuses a file that is not an image (400) and one key added twice (409)', async () => {
      const { first, base } = await make();
      const key = `albums/${first.user.id}/${NO_SUCH_ID}.jpg`;
      await putObjectDirect(key, Buffer.from('hello'), 'text/plain');
      await confirm(first, base, key).expect(400);

      const real = await upload(first, base);
      await confirm(first, base, real).expect(201);
      await confirm(first, base, real).expect(409);
      expect(await ctx.prisma.albumPhoto.count()).toBe(1);
    });

    it('allows 30 photos per person: the 31st is 409 for the link and the confirm, and the other person still has their own 30', async () => {
      const { first, second, base, scope } = await make();
      await fill(first, scope, 29);
      const lastKey = await upload(first, base);
      const secondKey = await upload(second, base);
      await fill(first, scope, 1, 29);

      await api(first).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: 10 }).expect(409);
      await confirm(first, base, lastKey).expect(409);
      expect(await album(first, base)).toMatchObject({ myCount: 30, canUpload: false, max: 30 });

      await confirm(second, base, secondKey).expect(201);
      expect(await album(second, base)).toMatchObject({ myCount: 1, canUpload: true });
    });

    it('holds the limit under parallel confirms: with 29 stored, exactly one of two wins', async () => {
      const { first, base, scope } = await make();
      await fill(first, scope, 29);
      const keys = [await upload(first, base), await upload(first, base)];

      const responses = await Promise.all(keys.map((key) => confirm(first, base, key)));

      expect(responses.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await ctx.prisma.albumPhoto.count({ where: { uploaderId: first.user.id } })).toBe(30);
    });

    it('lets people delete only their own photo; repeating a delete is 204 and the file is gone', async () => {
      const { first, second, base } = await make();
      const mine = await addPhoto(first, base);
      const key = (await ctx.prisma.albumPhoto.findUniqueOrThrow({ where: { id: mine.id } })).key;
      expect(await objectExists(key)).toBe(true);

      await api(second).delete(`${base}/photos/${mine.id}`).expect(403);
      expect(await ctx.prisma.albumPhoto.count()).toBe(1);
      expect(await objectExists(key)).toBe(true);

      await api(first).delete(`${base}/photos/${mine.id}`).expect(204);
      expect(await ctx.prisma.albumPhoto.count()).toBe(0);
      expect(await objectExists(key)).toBe(false);
      await api(first).delete(`${base}/photos/${mine.id}`).expect(204);
      await api(first).delete(`${base}/photos/${NO_SUCH_ID}`).expect(204);
      expect(await album(second, base)).toMatchObject({ photos: [] });
    });

    it('reports someone else’s photo: a report about the uploader that carries the photo; your own is 400', async () => {
      const { first, second, base } = await make();
      const photo = await addPhoto(first, base);

      await api(first).post(`${base}/photos/${photo.id}/report`).send({ reason: 'SPAM' }).expect(400);
      await api(second).post(`${base}/photos/${photo.id}/report`).send({ reason: 'RUDE' }).expect(400);
      await api(second).post(`${base}/photos/${NO_SUCH_ID}/report`).send({ reason: 'SPAM' }).expect(404);
      const res = await api(second).post(`${base}/photos/${photo.id}/report`).send({ reason: 'HARASSMENT', details: 'Not a trip photo' }).expect(201);

      expect(await ctx.prisma.report.findUniqueOrThrow({ where: { id: res.body.id } })).toMatchObject({
        reporterId: second.user.id,
        reportedUserId: first.user.id,
        reason: 'HARASSMENT',
        details: 'Not a trip photo',
        status: 'OPEN',
        albumPhotoId: photo.id,
      });
    });

    it('sends album-updated to both people and to nobody else, after an add and after a delete', async () => {
      const { first, second, outsider, base, scope } = await make();
      const [toFirst, toSecond, toOutsider] = [await connect(first), await connect(second), await connect(outsider)];

      const photo = await addPhoto(first, base);
      await api(first).delete(`${base}/photos/${photo.id}`).expect(204);
      await wait();

      const payload = { requestId: 'requestId' in scope ? scope.requestId : null, tripId: 'tripId' in scope ? scope.tripId : null };
      const expected = [1, 2].map(() => ({ event: 'album-updated', payload }));
      expect(toFirst.filter((e) => e.event === 'album-updated')).toEqual(expected);
      expect(toSecond.filter((e) => e.event === 'album-updated')).toEqual(expected);
      expect(toOutsider).toEqual([]);
    });
  });

  describe('when photos open', () => {
    it('is 403 before the trip starts, with the date; reading still works and says when it opens', async () => {
      const { a, base } = await match(day(1));
      await api(a).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: 10 }).expect(403).expect((res) => expect(res.body.message).toMatch(/^Photos open on \d{1,2} \w{3}$/));
      await confirm(a, base, `albums/${a.user.id}/${NO_SUCH_ID}.jpg`).expect(403);
      expect(await album(a, base)).toMatchObject({ opensOn: day(1), canUpload: false, photos: [] });
    });

    it('is allowed on the start date itself', async () => {
      const { a, base } = await match(day(0));
      await addPhoto(a, base);
    });

    it('uses the group trip start date', async () => {
      const { m1, base } = await group(day(1));
      await api(m1).post(`${base}/upload-url`).send({ contentType: 'image/jpeg', contentLength: 10 }).expect(403);
    });
  });

  describe('who sees a photo', () => {
    it('a block in a match closes the whole album for both people (404)', async () => {
      const { a, b, base } = await match();
      await addPhoto(a, base);
      await api(a).post('/blocks').send({ userId: b.user.id }).expect(204);
      await api(a).get(base).expect(404);
      await api(b).get(base).expect(404);
    });

    it('a block in a group hides only the two people’s photos from each other', async () => {
      const { host, m1, m2, base } = await group();
      const [ofHost, ofM1, ofM2] = [await addPhoto(host, base), await addPhoto(m1, base), await addPhoto(m2, base)];
      await api(m1).post('/blocks').send({ userId: m2.user.id }).expect(204);

      expect(idsOf(await album(host, base))).toEqual([ofHost.id, ofM1.id, ofM2.id].sort());
      expect(idsOf(await album(m1, base))).toEqual([ofHost.id, ofM1.id].sort());
      expect(idsOf(await album(m2, base))).toEqual([ofHost.id, ofM2.id].sort());
      // A hidden photo cannot be reported either.
      await api(m1).post(`${base}/photos/${ofM2.id}/report`).send({ reason: 'SPAM' }).expect(404);
    });

    it('someone who left the group gets 404, and their photos leave the album', async () => {
      const { host, m1, m2, tripId, base } = await group();
      await addPhoto(m2, base);
      const kept = await addPhoto(m1, base);

      await api(m2).post(`/groups/${tripId}/leave`).expect(204);

      await api(m2).get(base).expect(404);
      expect(idsOf(await album(host, base))).toEqual([kept.id]);
    });

    it('a banned person’s photos are hidden from the people they matched with', async () => {
      const { a, b, base } = await match();
      const admin = await loginAsAdmin(ctx);
      await addPhoto(a, base);
      const kept = await addPhoto(b, base);

      await api(admin).post(`/admin/users/${a.user.id}/ban`).send({ reason: 'Bad photos' }).expect(204);

      expect(idsOf(await album(b, base))).toEqual([kept.id]);
    });
  });

  describe('after the match or group ended', () => {
    it('a cancelled match stays open for photos: add, read, delete and report', async () => {
      const { a, b, requestId, base } = await match();
      const before = await addPhoto(b, base);
      await api(a).post(`/requests/${requestId}/cancel`).expect(204);

      expect(await album(a, base)).toMatchObject({ ended: true, canUpload: true });
      const added = await addPhoto(a, base);
      await api(a).post(`${base}/photos/${before.id}/report`).send({ reason: 'SPAM' }).expect(201);
      await api(a).delete(`${base}/photos/${added.id}`).expect(204);
    });

    it('a closed group stays open for photos for the members who stayed', async () => {
      const { host, m1, tripId, base } = await group();
      await api(host).post(`/trips/${tripId}/close`).expect(204);

      expect(await album(m1, base)).toMatchObject({ ended: true, canUpload: true });
      await addPhoto(m1, base);
    });
  });

  describe('removing an uploader for good', () => {
    // The demo-profile removal script hard-deletes users; their album rows must not block it.
    it('hard-deleting a group member succeeds and removes their photo rows but not other people’s', async () => {
      const { host, m1, base } = await group();
      await addPhoto(m1, base);
      const kept = await addPhoto(host, base);

      await ctx.prisma.user.delete({ where: { id: m1.user.id } });

      expect((await ctx.prisma.albumPhoto.findMany()).map((p) => p.id)).toEqual([kept.id]);
    });

    it('hard-deleting a match person removes the match’s photo rows with the match', async () => {
      const { a, base } = await match();
      await addPhoto(a, base);
      await ctx.prisma.user.delete({ where: { id: a.user.id } });
      expect(await ctx.prisma.albumPhoto.count()).toBe(0);
    });

    it('removing the match or group removes its photo rows', async () => {
      const { a, requestId, base } = await match();
      await addPhoto(a, base);
      await ctx.prisma.request.delete({ where: { id: requestId } });
      expect(await ctx.prisma.albumPhoto.count()).toBe(0);
    });

    it('a report about a photo survives the photo being deleted', async () => {
      const { a, b, base } = await match();
      const photo = await addPhoto(a, base);
      const reported = await api(b).post(`${base}/photos/${photo.id}/report`).send({ reason: 'SPAM' }).expect(201);

      await api(a).delete(`${base}/photos/${photo.id}`).expect(204);

      expect(await ctx.prisma.report.findUniqueOrThrow({ where: { id: reported.body.id } })).toMatchObject({ albumPhotoId: null });
    });
  });

  it('the database refuses an album photo that has both owners or neither', async () => {
    const { a, requestId } = await match();
    const { tripId } = await ctx.prisma.request.findUniqueOrThrow({ where: { id: requestId } });
    const row = { uploaderId: a.user.id, key: `albums/${a.user.id}/x.jpg`, etag: '"x"' };
    await expect(ctx.prisma.albumPhoto.create({ data: { ...row, requestId, tripId } })).rejects.toThrow();
    await expect(ctx.prisma.albumPhoto.create({ data: row })).rejects.toThrow();
  });
});
