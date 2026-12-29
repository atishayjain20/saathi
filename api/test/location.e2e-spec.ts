import { createHash } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginAsAdmin, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Audience = 'MATCH' | 'GROUP' | 'LINK';
type Event = { event: string; payload: Record<string, unknown> };

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// The routes answer only while LIVE_LOCATION_ENABLED is true. The flag is read when the app boots, so each describe boots its own app.
async function bootApp(flag: string | undefined) {
  if (flag === undefined) delete process.env.LIVE_LOCATION_ENABLED;
  else process.env.LIVE_LOCATION_ENABLED = flag;
  const ctx = await createTestApp();
  await ctx.app.listen(0);
  return { ctx, baseUrl: `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}` };
}

describe('live location, flag off (e2e)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ({ ctx } = await bootApp(undefined));
  });
  afterAll(() => ctx.app.close());
  beforeEach(() => resetDb(ctx.prisma));

  it('tells the app it is off and answers 404 on every other route, even with a good token and a real share', async () => {
    const me = await login(ctx);
    const auth = bearer(me.accessToken);
    await ctx.http().get('/location-shares/config').set(auth).expect(200).expect({ enabled: false });

    await ctx.http().post('/location-shares').set(auth).send({ audience: 'LINK', durationHours: 1 }).expect(404);
    await ctx.http().get('/location-shares/mine').set(auth).expect(404);
    await ctx.http().get('/location-shares?requestId=x').set(auth).expect(404);
    await ctx.http().post('/location-shares/x/stop').set(auth).expect(404);

    const row = await ctx.prisma.locationShare.create({
      data: { ownerId: me.user.id, audience: 'LINK', linkTokenHash: sha256('link'), deviceKeyHash: sha256('key'), expiresAt: new Date(Date.now() + 3_600_000) },
    });
    await ctx.http().post(`/location-shares/${row.id}/points`).set('X-Share-Key', 'key').send({ lat: 1, lng: 1, accuracyM: 5, at: new Date().toISOString() }).expect(404);
    await ctx.http().post(`/location-shares/${row.id}/end`).set('X-Share-Key', 'key').expect(404);
    await ctx.http().get('/location-shares/link').set('X-Link-Token', 'link').expect(404);
    expect(await ctx.prisma.locationShare.count()).toBe(1);
  });
});

describe('live location (e2e)', () => {
  let ctx: TestContext;
  let baseUrl: string;
  let route: { sourceCityId: number; destCityId: number };
  const open: Socket[] = [];
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ({ ctx, baseUrl } = await bootApp('true'));
  });
  afterEach(() => open.splice(0).forEach((socket) => socket.close()));
  afterAll(async () => {
    delete process.env.LIVE_LOCATION_ENABLED;
    await ctx.app.close();
  });
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
    ctx.pushes.length = 0;
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
  });
  const user = (name = 'Asha', gender: 'MALE' | 'FEMALE' = 'FEMALE') => loginVerified(ctx, { gender, name });

  // A live socket that remembers the location events it hears.
  const listen = async (who: Session) => {
    const socket = io(`${baseUrl}/chat`, { auth: { token: who.accessToken }, transports: ['websocket'], reconnection: false });
    open.push(socket);
    const events: Event[] = [];
    socket.onAny((event, payload) => events.push({ event, payload }));
    await new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(undefined));
      socket.once('connect_error', reject);
    });
    const heard = (name: string) => events.filter((entry) => entry.event === name).map((entry) => entry.payload);
    const waitFor = async (name: string, count = 1) => {
      for (let waited = 0; heard(name).length < count && waited < 3000; waited += 25) await sleep(25);
      expect(heard(name).length).toBeGreaterThanOrEqual(count);
    };
    return { events, heard, waitFor };
  };

  // An ACCEPTED match: a request from `from` on a trip of `to`.
  const requestBetween = async (from: Session, to: Session) => {
    const trip = await ctx.prisma.trip.create({
      data: { ownerId: to.user.id, ...route, dateFrom: new Date(`${day(5)}T00:00:00Z`), dateTo: new Date(`${day(6)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
    });
    return (await ctx.prisma.request.create({ data: { tripId: trip.id, fromUserId: from.user.id, toUserId: to.user.id } })).id;
  };
  const matched = async () => {
    const a = await user('Asha');
    const b = await user('Ravi', 'MALE');
    return { a, b, requestId: await requestBetween(a, b) };
  };

  // A group (through the real endpoints) with a host and `names.length` members, all verified women so the rules pass.
  const group = async (names: string[]) => {
    const host = await user('Hema');
    const postTrip = async (who: Session) =>
      (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;
    const tripId = await postTrip(host);
    await api(host).post(`/trips/${tripId}/group`).expect(204);
    const members: Session[] = [];
    for (const name of names) {
      const who = await user(name);
      const own = await postTrip(who);
      await api(who).post(`/trips/${own}/join-requests`).send({ targetTripId: tripId }).expect(201);
      await api(host).post(`/groups/${tripId}/requests/${who.user.id}/approve`).expect(204);
      members.push(who);
    }
    return { host, members, tripId };
  };

  type Started = { share: { id: string; audience: Audience; requestId: string | null; tripId: string | null; expiresAt: string; pointAt: string | null }; deviceKey: string; linkToken?: string };
  const start = async (who: Session, body: object) => (await api(who).post('/location-shares').send({ durationHours: 4, ...body }).expect(201)).body as Started;
  const startMatch = (who: Session, requestId: string) => start(who, { audience: 'MATCH', requestId });
  const startGroup = (who: Session, tripId: string) => start(who, { audience: 'GROUP', tripId });
  const startLink = (who: Session) => start(who, { audience: 'LINK' });

  const point = (shareId: string, key: string | undefined, body: object = {}) => {
    const req = ctx.http().post(`/location-shares/${shareId}/points`);
    if (key !== undefined) req.set('X-Share-Key', key);
    return req.send({ lat: 12.9716, lng: 77.5946, accuracyM: 20, at: new Date().toISOString(), ...body });
  };
  const rowOf = (id: string) => ctx.prisma.locationShare.findUnique({ where: { id } });
  const viewers = async (who: Session, query: string) => (await api(who).get(`/location-shares?${query}`).expect(200)).body as { id: string; ownerId: string; lat: number | null }[];
  const link = (token?: string) => {
    const req = ctx.http().get('/location-shares/link');
    return token === undefined ? req : req.set('X-Link-Token', token);
  };
  const expire = (id: string) => ctx.prisma.locationShare.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });

  describe('starting', () => {
    it('config says on; a MATCH start returns the share, a device key shown once, and stores only hashes', async () => {
      const { a, requestId } = await matched();
      await api(a).get('/location-shares/config').expect(200).expect({ enabled: true });

      const started = await startMatch(a, requestId);

      expect(Object.keys(started).sort()).toEqual(['deviceKey', 'share']);
      expect(started.share).toMatchObject({ audience: 'MATCH', requestId, tripId: null, pointAt: null });
      expect(Object.keys(started.share).sort()).toEqual(['audience', 'expiresAt', 'id', 'pointAt', 'requestId', 'tripId']);
      expect(started.deviceKey).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const hours = (new Date(started.share.expiresAt).getTime() - Date.now()) / 3_600_000;
      expect(hours).toBeGreaterThan(3.9);
      expect(hours).toBeLessThanOrEqual(4);

      const row = await rowOf(started.share.id);
      expect(row).toMatchObject({ ownerId: a.user.id, audience: 'MATCH', requestId, deviceKeyHash: sha256(started.deviceKey), linkTokenHash: null, lat: null });
      expect(JSON.stringify(row)).not.toContain(started.deviceKey);

      const mine = (await api(a).get('/location-shares/mine').expect(200)).body;
      expect(mine).toEqual([started.share]);
      expect(JSON.stringify(mine)).not.toContain(started.deviceKey);
    });

    it('a LINK start also returns a link token, stored only as a hash; one device key and one link token are different secrets', async () => {
      const a = await user();
      const started = await startLink(a);
      expect(started.linkToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(started.linkToken).not.toBe(started.deviceKey);
      expect(await rowOf(started.share.id)).toMatchObject({ audience: 'LINK', requestId: null, tripId: null, linkTokenHash: sha256(started.linkToken!), deviceKeyHash: sha256(started.deviceKey) });
      expect(JSON.stringify(await rowOf(started.share.id))).not.toContain(started.linkToken);
    });

    it('rejects a bad body: unknown duration, a missing or extra target, an unknown field', async () => {
      const { a, requestId } = await matched();
      const post = (body: object) => api(a).post('/location-shares').send(body);
      await post({ audience: 'LINK', durationHours: 2 }).expect(400);
      await post({ audience: 'LINK', durationHours: '4' }).expect(400);
      await post({ audience: 'LINK' }).expect(400);
      await post({ audience: 'NOBODY', durationHours: 1 }).expect(400);
      await post({ audience: 'MATCH', durationHours: 1 }).expect(400);
      await post({ audience: 'MATCH', requestId, tripId: requestId, durationHours: 1 }).expect(400);
      await post({ audience: 'GROUP', durationHours: 1 }).expect(400);
      await post({ audience: 'GROUP', tripId: requestId, requestId, durationHours: 1 }).expect(400);
      await post({ audience: 'LINK', requestId, durationHours: 1 }).expect(400);
      await post({ audience: 'LINK', durationHours: 1, ownerId: a.user.id }).expect(400);
      for (const hours of [1, 4, 8]) await post({ audience: 'LINK', durationHours: hours }).expect(201);
      expect(await ctx.prisma.locationShare.count()).toBe(1); // the three LINK starts replaced each other
    });

    it('needs a login', async () => {
      await ctx.http().post('/location-shares').send({ audience: 'LINK', durationHours: 1 }).expect(401);
      await ctx.http().get('/location-shares/mine').expect(401);
      await ctx.http().get('/location-shares?requestId=x').expect(401);
      await ctx.http().post('/location-shares/x/stop').expect(401);
      await ctx.http().get('/location-shares/config').expect(401);
    });

    it('MATCH: a stranger, an unknown id, and a person who is not in the match get 404; a cancelled match is 403', async () => {
      const { a, b, requestId } = await matched();
      const stranger = await user('Sam', 'MALE');
      await api(stranger).post('/location-shares').send({ audience: 'MATCH', requestId, durationHours: 1 }).expect(404);
      await api(a).post('/location-shares').send({ audience: 'MATCH', requestId: UNKNOWN_ID, durationHours: 1 }).expect(404);
      expect(await ctx.prisma.locationShare.count()).toBe(0);

      await api(b).post(`/requests/${requestId}/cancel`).expect(204);
      await api(a).post('/location-shares').send({ audience: 'MATCH', requestId, durationHours: 1 }).expect(403).expect((res) => expect(res.body.message).toBe('This chat is closed'));
      expect(await ctx.prisma.locationShare.count()).toBe(0);
    });

    it('MATCH: a block cancels the match, so neither side can start; the other still counts as a stranger', async () => {
      const { a, b, requestId } = await matched();
      await api(a).post('/blocks').send({ userId: b.user.id }).expect(204);
      await api(a).post('/location-shares').send({ audience: 'MATCH', requestId, durationHours: 1 }).expect(403);
      await api(b).post('/location-shares').send({ audience: 'MATCH', requestId, durationHours: 1 }).expect(403);
    });

    it('MATCH: an ACCEPTED match with a block row (the block hook missed) is refused', async () => {
      const { a, b, requestId } = await matched();
      await ctx.prisma.block.create({ data: { blockerId: b.user.id, blockedId: a.user.id } });
      await api(a).post('/location-shares').send({ audience: 'MATCH', requestId, durationHours: 1 }).expect(404);
    });

    it('GROUP: members start; a stranger, a person who left, and a person who was removed get 404; an ended group is 403', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila', 'Tara']);
      const [mira, nila, tara] = members;
      const stranger = await user('Sam', 'MALE');
      await api(stranger).post('/location-shares').send({ audience: 'GROUP', tripId, durationHours: 1 }).expect(404);
      await api(mira).post(`/groups/${tripId}/leave`).expect(204);
      await api(mira).post('/location-shares').send({ audience: 'GROUP', tripId, durationHours: 1 }).expect(404);
      await api(host).post(`/groups/${tripId}/members/${nila.user.id}/remove`).expect(204);
      await api(nila).post('/location-shares').send({ audience: 'GROUP', tripId, durationHours: 1 }).expect(404);

      const started = await startGroup(tara, tripId);
      expect(started.share).toMatchObject({ audience: 'GROUP', tripId, requestId: null });
      await startGroup(host, tripId);

      await api(host).post(`/trips/${tripId}/close`).expect(204);
      await api(tara).post('/location-shares').send({ audience: 'GROUP', tripId, durationHours: 1 }).expect(403).expect((res) => expect(res.body.message).toBe('This group has ended'));
    });

    it('starting again for the same chat, group or link replaces the old share; at most 3 are active, the 4th is 409, and an expired share does not count', async () => {
      const { a, requestId } = await matched();
      const first = await startMatch(a, requestId);
      const second = await startMatch(a, requestId);
      expect(second.share.id).not.toBe(first.share.id);
      expect(await rowOf(first.share.id)).toBeNull();
      expect(await rowOf(second.share.id)).not.toBeNull();
      await point(first.share.id, first.deviceKey).expect(410);

      const { host, members, tripId } = await group(['Mira']);
      const [mira] = members;
      const [match1, match2] = [await requestBetween(mira, host), await requestBetween(mira, await user('Omar', 'MALE'))];
      await startLink(mira);
      await startGroup(mira, tripId);
      const third = await startMatch(mira, match1);
      await startGroup(mira, tripId); // replacing at the limit is fine
      await startLink(mira);
      expect(await ctx.prisma.locationShare.count({ where: { ownerId: mira.user.id } })).toBe(3);

      await api(mira).post('/location-shares').send({ audience: 'MATCH', requestId: match2, durationHours: 1 }).expect(409).expect((res) => expect(res.body.message).toBe('You can share with up to 3 at a time'));
      expect(await ctx.prisma.locationShare.count({ where: { ownerId: mira.user.id } })).toBe(3);

      await expire(third.share.id);
      await api(mira).post('/location-shares').send({ audience: 'MATCH', requestId: match2, durationHours: 1 }).expect(201);
    });

    it('tells the other person: a socket event and one push with the first name only, for MATCH; the group members minus the owner and anyone blocked with the owner, for GROUP; nobody for LINK', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const aSocket = await listen(a);
      const started = await startMatch(a, requestId);

      await bSocket.waitFor('location-updated');
      expect(bSocket.heard('location-updated')).toEqual([
        { share: { id: started.share.id, ownerId: a.user.id, lat: null, lng: null, accuracyM: null, pointAt: null, expiresAt: started.share.expiresAt }, requestId, tripId: null },
      ]);
      expect(ctx.pushes).toEqual([
        { userIds: [b.user.id], push: { title: 'Live location', body: 'Asha is sharing live location', url: `chat/${requestId}`, tag: `location-${started.share.id}` } },
      ]);
      await sleep(200);
      expect(aSocket.heard('location-updated')).toEqual([]);

      ctx.pushes.length = 0;
      const { host, members, tripId } = await group(['Mira', 'Nila', 'Tara']);
      const [mira, nila, tara] = members;
      await api(nila).post('/blocks').send({ userId: tara.user.id }).expect(204); // two members, not the host: both stay in the group
      const sockets = { host: await listen(host), mira: await listen(mira), nila: await listen(nila), tara: await listen(tara) };
      ctx.pushes.length = 0;
      const group1 = await startGroup(tara, tripId);

      await sockets.host.waitFor('location-updated');
      await sockets.mira.waitFor('location-updated');
      await sleep(200);
      expect(sockets.nila.heard('location-updated')).toEqual([]);
      expect(sockets.tara.heard('location-updated')).toEqual([]);
      expect(sockets.host.heard('location-updated')[0]).toMatchObject({ share: { id: group1.share.id, ownerId: tara.user.id }, requestId: null, tripId });
      expect(ctx.pushes).toHaveLength(1);
      expect([...ctx.pushes[0].userIds].sort()).toEqual([host.user.id, mira.user.id].sort());
      expect(ctx.pushes[0].push).toEqual({ title: 'Live location', body: 'Tara is sharing live location', url: `groups/${tripId}`, tag: `location-${group1.share.id}` });

      ctx.pushes.length = 0;
      await startLink(a);
      await sleep(200);
      expect(ctx.pushes).toEqual([]);
    });

    it('sweeps expired rows when a share starts and when "mine" is read', async () => {
      const a = await user();
      const old = await startLink(a);
      await expire(old.share.id);
      expect(await rowOf(old.share.id)).not.toBeNull();
      const fresh = await startLink(a);
      expect(await rowOf(old.share.id)).toBeNull();

      const stale = await ctx.prisma.locationShare.create({ data: { ownerId: a.user.id, audience: 'LINK', deviceKeyHash: sha256('k2'), expiresAt: new Date(Date.now() - 1000) } });
      expect((await api(a).get('/location-shares/mine').expect(200)).body.map((share: { id: string }) => share.id)).toEqual([fresh.share.id]);
      expect(await rowOf(stale.id)).toBeNull();
    });
  });

  describe('points from the device', () => {
    it('stores the latest point rounded to 5 decimals, answers 204, and the viewer hears it and can read it', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const started = await startMatch(a, requestId);
      const at = new Date(Date.now() - 30_000).toISOString();

      await point(started.share.id, started.deviceKey, { lat: 12.971599999, lng: 77.594612345, accuracyM: 18.5, at }).expect(204).expect('');

      expect(await rowOf(started.share.id)).toMatchObject({ lat: 12.9716, lng: 77.59461, accuracyM: 18.5, pointAt: new Date(at) });
      await bSocket.waitFor('location-updated', 2);
      expect(bSocket.heard('location-updated')[1]).toEqual({
        share: { id: started.share.id, ownerId: a.user.id, lat: 12.9716, lng: 77.59461, accuracyM: 18.5, pointAt: at, expiresAt: started.share.expiresAt },
        requestId,
        tripId: null,
      });
      expect(await viewers(b, `requestId=${requestId}`)).toEqual([bSocket.heard('location-updated')[1].share]);
      expect((await api(a).get('/location-shares/mine').expect(200)).body[0].pointAt).toBe(at);
    });

    it('checks the point: range, type, missing fields, extra fields, an at that is not a date', async () => {
      const a = await user();
      const { share, deviceKey } = await startLink(a);
      for (const bad of [{ lat: 90.1 }, { lat: -91 }, { lng: 180.5 }, { lng: -181 }, { accuracyM: -1 }, { accuracyM: 10001 }, { lat: '12.9' }, { lat: null }, { at: 'yesterday' }, { at: 123 }, { extra: 1 }]) {
        await point(share.id, deviceKey, bad).expect(400);
      }
      await ctx.http().post(`/location-shares/${share.id}/points`).set('X-Share-Key', deviceKey).send({ lat: 1, lng: 1 }).expect(400);
      await point(share.id, deviceKey, { lat: 90, lng: -180, accuracyM: 0, at: new Date(Date.now() - 60_000).toISOString() }).expect(204);
      expect(await rowOf(share.id)).toMatchObject({ lat: 90, lng: -180, accuracyM: 0 });
      await point(share.id, deviceKey, { lat: -90, lng: 180, accuracyM: 10000, at: new Date(Date.now() + 5_000).toISOString() }).expect(204);
      expect(await rowOf(share.id)).toMatchObject({ lat: -90, lng: 180, accuracyM: 10000 });
    });

    it('ignores a point older than the stored one, accepts but does not write one within 10 s, clamps a future time to now', async () => {
      const a = await user();
      const { share, deviceKey } = await startLink(a);
      const ago = (seconds: number) => new Date(Date.now() - seconds * 1000).toISOString();

      await point(share.id, deviceKey, { lat: 10, at: ago(60) }).expect(204);
      expect((await rowOf(share.id))?.lat).toBe(10);
      await point(share.id, deviceKey, { lat: 20, at: ago(55) }).expect(204); // 5 s after the stored one
      expect((await rowOf(share.id))?.lat).toBe(10);
      await point(share.id, deviceKey, { lat: 30, at: ago(120) }).expect(204); // out of order
      expect((await rowOf(share.id))?.lat).toBe(10);
      await point(share.id, deviceKey, { lat: 40, at: ago(40) }).expect(204);
      expect((await rowOf(share.id))?.lat).toBe(40);

      const before = Date.now();
      await point(share.id, deviceKey, { lat: 50, at: new Date(Date.now() + 3_600_000).toISOString() }).expect(204);
      const row = (await rowOf(share.id))!;
      expect(row.lat).toBe(50);
      expect(row.pointAt!.getTime()).toBeLessThanOrEqual(Date.now());
      expect(row.pointAt!.getTime()).toBeGreaterThan(before - 1000);
    });

    it('a skipped or ignored point sends no socket event', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const { share, deviceKey } = await startMatch(a, requestId);
      await point(share.id, deviceKey, { at: new Date(Date.now() - 60_000).toISOString() }).expect(204);
      await bSocket.waitFor('location-updated', 2);
      await point(share.id, deviceKey, { at: new Date(Date.now() - 55_000).toISOString() }).expect(204);
      await point(share.id, deviceKey, { at: new Date(Date.now() - 600_000).toISOString() }).expect(204);
      await sleep(300);
      expect(bSocket.heard('location-updated')).toHaveLength(2);
    });

    it('a wrong key (another share\'s key, the link token) answers 410 exactly like an id that is gone, so nobody can probe; a missing, empty, oversize key or a login alone is 404; nothing changes', async () => {
      const a = await user();
      const other = await user('Omar', 'MALE');
      const mine = await startLink(a);
      const theirs = await startLink(other);
      const wrongKey = await point(mine.share.id, theirs.deviceKey).expect(410);
      const unknownId = await point(UNKNOWN_ID, theirs.deviceKey).expect(410);
      expect(wrongKey.body).toEqual(unknownId.body);
      await point(mine.share.id, mine.linkToken).expect(410);
      await point(mine.share.id, undefined).expect(404);
      await point(UNKNOWN_ID, undefined).expect(404);
      await point(mine.share.id, '').expect(404);
      await point(mine.share.id, 'x'.repeat(5000)).expect(404);
      await ctx.http().post(`/location-shares/${mine.share.id}/points`).set(bearer(a.accessToken)).send({ lat: 1, lng: 1, accuracyM: 1, at: new Date().toISOString() }).expect(404); // a login is not a device key
      expect((await rowOf(mine.share.id))?.lat).toBeNull();
      expect(await rowOf(mine.share.id)).not.toBeNull();
    });

    it('an expired share answers 410 and is deleted, and nobody can read it any more', async () => {
      const { a, b, requestId } = await matched();
      const match = await startMatch(a, requestId);
      const linked = await startLink(a);
      await expire(match.share.id);
      await expire(linked.share.id);
      expect(await viewers(b, `requestId=${requestId}`)).toEqual([]);
      await link(linked.linkToken).expect(404);
      await point(match.share.id, match.deviceKey).expect(410);
      expect(await rowOf(match.share.id)).toBeNull();
      await point(linked.share.id, linked.deviceKey).expect(410);
      expect(await rowOf(linked.share.id)).toBeNull();
    });

    it('re-checks the audience rule on every point, so a missed hook cannot leak: each failed rule deletes the row and answers 410', async () => {
      const cases: [string, (ctxs: { a: Session; b: Session; requestId: string }) => Promise<unknown>][] = [
        ['match cancelled', ({ requestId }) => ctx.prisma.request.update({ where: { id: requestId }, data: { status: 'CANCELLED' } })],
        ['block row', ({ a, b }) => ctx.prisma.block.create({ data: { blockerId: b.user.id, blockedId: a.user.id } })],
        ['owner banned', ({ a }) => ctx.prisma.user.update({ where: { id: a.user.id }, data: { bannedAt: new Date() } })],
        ['owner deleted', ({ a }) => ctx.prisma.user.update({ where: { id: a.user.id }, data: { deletedAt: new Date() } })],
      ];
      for (const [name, breakIt] of cases) {
        const pair = await matched();
        const { share, deviceKey } = await startMatch(pair.a, pair.requestId);
        await breakIt(pair);
        await point(share.id, deviceKey).expect(410);
        expect({ name, row: await rowOf(share.id) }).toEqual({ name, row: null });
      }

      const { members, tripId } = await group(['Mira']);
      const [mira] = members;
      const left = await startGroup(mira, tripId);
      await ctx.prisma.tripMember.update({ where: { tripId_userId: { tripId, userId: mira.user.id } }, data: { status: 'LEFT' } });
      await point(left.share.id, left.deviceKey).expect(410);
      expect(await rowOf(left.share.id)).toBeNull();

      await ctx.prisma.tripMember.update({ where: { tripId_userId: { tripId, userId: mira.user.id } }, data: { status: 'MEMBER' } });
      const ended = await startGroup(mira, tripId);
      await ctx.prisma.trip.update({ where: { id: tripId }, data: { status: 'CLOSED' } });
      await point(ended.share.id, ended.deviceKey).expect(410);
      expect(await rowOf(ended.share.id)).toBeNull();
    });

    it('a viewer read also re-checks: a cancelled match, an ended group, an owner who left, and a block row hide the share', async () => {
      const { a, b, requestId } = await matched();
      const match = await startMatch(a, requestId);
      await point(match.share.id, match.deviceKey).expect(204);
      expect(await viewers(b, `requestId=${requestId}`)).toHaveLength(1);
      await ctx.prisma.request.update({ where: { id: requestId }, data: { status: 'CANCELLED' } });
      expect(await viewers(b, `requestId=${requestId}`)).toEqual([]);
      expect(await rowOf(match.share.id)).toBeNull();

      const { host, members, tripId } = await group(['Mira', 'Nila']);
      const [mira, nila] = members;
      const miraShare = await startGroup(mira, tripId);
      await point(miraShare.share.id, miraShare.deviceKey).expect(204);
      expect((await viewers(host, `tripId=${tripId}`)).map((share) => share.ownerId)).toEqual([mira.user.id]);
      await ctx.prisma.block.create({ data: { blockerId: nila.user.id, blockedId: mira.user.id } });
      expect(await viewers(nila, `tripId=${tripId}`)).toEqual([]);
      expect(await viewers(host, `tripId=${tripId}`)).toHaveLength(1);
      await ctx.prisma.tripMember.update({ where: { tripId_userId: { tripId, userId: mira.user.id } }, data: { status: 'LEFT' } });
      expect(await viewers(host, `tripId=${tripId}`)).toEqual([]);
      await ctx.prisma.tripMember.update({ where: { tripId_userId: { tripId, userId: mira.user.id } }, data: { status: 'MEMBER' } });
      await ctx.prisma.trip.update({ where: { id: tripId }, data: { status: 'CLOSED' } });
      expect(await viewers(host, `tripId=${tripId}`)).toEqual([]);
      expect(await rowOf(miraShare.share.id)).toBeNull();
    });
  });

  describe('who can read', () => {
    it('only the other person in the match: a stranger gets 404, the owner does not see their own share, query rules are 400', async () => {
      const { a, b, requestId } = await matched();
      const stranger = await user('Sam', 'MALE');
      const started = await startMatch(a, requestId);
      await point(started.share.id, started.deviceKey).expect(204);

      expect(await viewers(b, `requestId=${requestId}`)).toHaveLength(1);
      expect(await viewers(a, `requestId=${requestId}`)).toEqual([]);
      await api(stranger).get(`/location-shares?requestId=${requestId}`).expect(404);
      await api(stranger).get(`/location-shares?requestId=${UNKNOWN_ID}`).expect(404);
      await api(b).get('/location-shares').expect(400);
      await api(b).get(`/location-shares?requestId=${requestId}&tripId=${requestId}`).expect(400);
      expect((await api(stranger).get('/location-shares/mine').expect(200)).body).toEqual([]);
    });

    it('only current group members, without anyone blocked with the owner; a former member and a stranger get 404', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila', 'Tara']);
      const [mira, nila, tara] = members;
      const stranger = await user('Sam', 'MALE');
      await api(nila).post('/blocks').send({ userId: tara.user.id }).expect(204);
      const started = await startGroup(tara, tripId);
      await point(started.share.id, started.deviceKey).expect(204);

      expect((await viewers(host, `tripId=${tripId}`))[0]).toMatchObject({ id: started.share.id, ownerId: tara.user.id, lat: 12.9716 });
      expect(await viewers(mira, `tripId=${tripId}`)).toHaveLength(1);
      expect(await viewers(nila, `tripId=${tripId}`)).toEqual([]);
      expect(await viewers(tara, `tripId=${tripId}`)).toEqual([]);
      await api(stranger).get(`/location-shares?tripId=${tripId}`).expect(404);
      await api(mira).post(`/groups/${tripId}/leave`).expect(204);
      await api(mira).get(`/location-shares?tripId=${tripId}`).expect(404);
    });
  });

  describe('stopping', () => {
    it('the owner stops: 204, the row and its point are gone, the viewer is told, a repeat is 204, the device key is dead (410)', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const { share, deviceKey } = await startMatch(a, requestId);
      await point(share.id, deviceKey).expect(204);

      await api(a).post(`/location-shares/${share.id}/stop`).expect(204);
      await api(a).post(`/location-shares/${share.id}/stop`).expect(204);

      expect(await rowOf(share.id)).toBeNull();
      await bSocket.waitFor('location-ended');
      expect(bSocket.heard('location-ended')).toEqual([{ shareId: share.id, requestId, tripId: null }]);
      expect(await viewers(b, `requestId=${requestId}`)).toEqual([]);
      await point(share.id, deviceKey).expect(410);
      expect((await api(a).get('/location-shares/mine').expect(200)).body).toEqual([]);
    });

    it('someone else cannot stop my share (204, nothing changes)', async () => {
      const { a, b, requestId } = await matched();
      const { share } = await startMatch(a, requestId);
      await api(b).post(`/location-shares/${share.id}/stop`).expect(204);
      expect(await rowOf(share.id)).not.toBeNull();
    });

    it('the notification Stop button: /end with the device key ends it and tells the viewer; a wrong key is a 204 that changes nothing; a repeat is 204', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const { share, deviceKey } = await startMatch(a, requestId);
      const end = (key?: string) => {
        const req = ctx.http().post(`/location-shares/${share.id}/end`);
        return key === undefined ? req : req.set('X-Share-Key', key);
      };

      await end().expect(404);
      await ctx.http().post(`/location-shares/${UNKNOWN_ID}/end`).expect(404);
      // A wrong key is a quiet no-op, the same answer as for an id that is gone, so nobody can probe.
      await end('wrong').expect(204);
      await ctx.http().post(`/location-shares/${UNKNOWN_ID}/end`).set('X-Share-Key', 'wrong').expect(204);
      expect(await rowOf(share.id)).not.toBeNull();
      await end(deviceKey).expect(204);
      expect(await rowOf(share.id)).toBeNull();
      await bSocket.waitFor('location-ended');
      await end(deviceKey).expect(204);
      await point(share.id, deviceKey).expect(410);
    });
  });

  describe('every stop path deletes the row, tells the viewer, and gives the device 410', () => {
    // Each case starts shares, runs the event through its real endpoint, then checks the row is gone and the device is told 410.
    const expectEnded = async (shares: Started[]) => {
      for (const started of shares) {
        expect({ id: started.share.id, row: await rowOf(started.share.id) }).toEqual({ id: started.share.id, row: null });
        await point(started.share.id, started.deviceKey).expect(410);
      }
    };

    it('unmatch', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const mine = await startMatch(a, requestId);
      const theirs = await startMatch(b, requestId);
      const aSocket = await listen(a);

      await api(b).post(`/requests/${requestId}/cancel`).expect(204);

      await expectEnded([mine, theirs]);
      await bSocket.waitFor('location-ended');
      await aSocket.waitFor('location-ended');
      expect(bSocket.heard('location-ended')).toContainEqual({ shareId: mine.share.id, requestId, tripId: null });
      expect(aSocket.heard('location-ended')).toContainEqual({ shareId: theirs.share.id, requestId, tripId: null });
    });

    it('block between matched people', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const mine = await startMatch(a, requestId);
      await api(b).post('/blocks').send({ userId: a.user.id }).expect(204);
      await expectEnded([mine]);
      await bSocket.waitFor('location-ended');
    });

    it('a member leaves: only their group shares end', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila']);
      const [mira, nila] = members;
      const hostSocket = await listen(host);
      const miraShare = await startGroup(mira, tripId);
      const nilaShare = await startGroup(nila, tripId);
      const miraLink = await startLink(mira);

      await api(mira).post(`/groups/${tripId}/leave`).expect(204);

      await expectEnded([miraShare]);
      expect(await rowOf(nilaShare.share.id)).not.toBeNull();
      expect(await rowOf(miraLink.share.id)).not.toBeNull(); // the family link is not tied to the group
      await hostSocket.waitFor('location-ended');
      expect(hostSocket.heard('location-ended')).toEqual([{ shareId: miraShare.share.id, requestId: null, tripId }]);
    });

    it('the host removes a member', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila']);
      const [mira, nila] = members;
      const miraShare = await startGroup(mira, tripId);
      const nilaShare = await startGroup(nila, tripId);
      await api(host).post(`/groups/${tripId}/members/${mira.user.id}/remove`).expect(204);
      await expectEnded([miraShare]);
      expect(await rowOf(nilaShare.share.id)).not.toBeNull();
    });

    it('the host closes the group trip: every group share of that trip ends, the people are told', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila']);
      const [mira, nila] = members;
      const miraSocket = await listen(mira);
      const hostShare = await startGroup(host, tripId);
      const nilaShare = await startGroup(nila, tripId);
      const hostLink = await startLink(host);

      await api(host).post(`/trips/${tripId}/close`).expect(204);

      await expectEnded([hostShare, nilaShare]);
      expect(await rowOf(hostLink.share.id)).not.toBeNull();
      await miraSocket.waitFor('location-ended', 2);
      expect(miraSocket.heard('location-ended').map((e) => e.shareId).sort()).toEqual([hostShare.share.id, nilaShare.share.id].sort());
    });

    it('a host who blocks a member (or a member who blocks the host) removes them, so their group share ends; two members who block each other keep theirs', async () => {
      const { host, members, tripId } = await group(['Mira', 'Nila', 'Tara']);
      const [mira, nila, tara] = members;
      const miraShare = await startGroup(mira, tripId);
      const nilaShare = await startGroup(nila, tripId);
      const taraShare = await startGroup(tara, tripId);

      await api(host).post('/blocks').send({ userId: mira.user.id }).expect(204); // host blocks a member
      await expectEnded([miraShare]);
      await api(nila).post('/blocks').send({ userId: host.user.id }).expect(204); // member blocks the host
      await expectEnded([nilaShare]);

      expect(await rowOf(taraShare.share.id)).not.toBeNull();
    });

    it('an admin bans the owner: all their shares end (match, group, link)', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const matchShare = await startMatch(a, requestId);
      const linkShare = await startLink(a);
      const admin = await loginAsAdmin(ctx);

      await ctx.http().post(`/admin/users/${a.user.id}/ban`).set(bearer(admin.accessToken)).send({ reason: 'Harassment reports' }).expect(204);

      await expectEnded([matchShare, linkShare]);
      await link(linkShare.linkToken).expect(404);
      await bSocket.waitFor('location-ended');
      expect(bSocket.heard('location-ended')).toEqual([{ shareId: matchShare.share.id, requestId, tripId: null }]);
    });

    it('an admin bans the other person in a match: the shares on that match end, including the one by the person who was not banned', async () => {
      const { a, b, requestId } = await matched();
      const mine = await startMatch(a, requestId);
      const admin = await loginAsAdmin(ctx);
      await ctx.http().post(`/admin/users/${b.user.id}/ban`).set(bearer(admin.accessToken)).send({ reason: 'Spam account' }).expect(204);
      await expectEnded([mine]);
    });

    it('an admin bans a group host: the group ends, so every group share in it ends', async () => {
      const { host, members, tripId } = await group(['Mira']);
      const [mira] = members;
      const miraShare = await startGroup(mira, tripId);
      const hostShare = await startGroup(host, tripId);
      const miraLink = await startLink(mira);
      const admin = await loginAsAdmin(ctx);

      await ctx.http().post(`/admin/users/${host.user.id}/ban`).set(bearer(admin.accessToken)).send({ reason: 'Fake profile' }).expect(204);

      await expectEnded([miraShare, hostShare]);
      expect(await rowOf(miraLink.share.id)).not.toBeNull();
    });

    it('an admin bans a group member: only their shares end', async () => {
      const { members, tripId } = await group(['Mira', 'Nila']);
      const [mira, nila] = members;
      const miraShare = await startGroup(mira, tripId);
      const nilaShare = await startGroup(nila, tripId);
      const admin = await loginAsAdmin(ctx);
      await ctx.http().post(`/admin/users/${mira.user.id}/ban`).set(bearer(admin.accessToken)).send({ reason: 'Harassment reports' }).expect(204);
      await expectEnded([miraShare]);
      expect(await rowOf(nilaShare.share.id)).not.toBeNull();
    });

    it('account deletion by the owner: every share of theirs ends and the point is gone', async () => {
      const { a, b, requestId } = await matched();
      const bSocket = await listen(b);
      const matchShare = await startMatch(a, requestId);
      const linkShare = await startLink(a);
      await point(matchShare.share.id, matchShare.deviceKey).expect(204);

      await ctx.http().delete('/me').set(bearer(a.accessToken)).expect(204);

      await expectEnded([matchShare, linkShare]);
      await link(linkShare.linkToken).expect(404);
      await bSocket.waitFor('location-ended');
      expect(await ctx.prisma.locationShare.count()).toBe(0);
    });

    it('account deletion of the other person in a match ends the share on that match; a deleted group host ends the group shares', async () => {
      const { a, b, requestId } = await matched();
      const mine = await startMatch(a, requestId);
      await ctx.http().delete('/me').set(bearer(b.accessToken)).expect(204);
      await expectEnded([mine]);

      const { host, members, tripId } = await group(['Mira']);
      const [mira] = members;
      const miraShare = await startGroup(mira, tripId);
      const miraLink = await startLink(mira);
      await ctx.http().delete('/me').set(bearer(host.accessToken)).expect(204);
      await expectEnded([miraShare]);
      expect(await rowOf(miraLink.share.id)).not.toBeNull();
    });
  });

  describe('the family link', () => {
    it('needs no login: the first name and the point only, no store, no index; before the first point lat and lng are null', async () => {
      const owner = await user('Asha Rao');
      const { share, linkToken, deviceKey } = await startLink(owner);

      const before = await link(linkToken).expect(200);
      expect(before.body).toEqual({ firstName: 'Asha', lat: null, lng: null, accuracyM: null, pointAt: null, expiresAt: share.expiresAt });
      expect(before.headers['cache-control']).toBe('no-store');
      expect(before.headers['x-robots-tag']).toBe('noindex, nofollow');

      const at = new Date(Date.now() - 5_000).toISOString();
      await point(share.id, deviceKey, { at }).expect(204);
      const after = await link(linkToken).expect(200);
      expect(after.body).toEqual({ firstName: 'Asha', lat: 12.9716, lng: 77.5946, accuracyM: 20, pointAt: at, expiresAt: share.expiresAt });
      expect(JSON.stringify(after.body)).not.toMatch(/Rao|ownerId|phone|photo/);
    });

    it('404 for a missing, wrong, truncated, device-key, expired, stopped, banned-owner or replaced token, all alike, and the headers are still set', async () => {
      const owner = await user();
      const first = await startLink(owner);
      const token = first.linkToken!;
      const alike = async (res: Awaited<ReturnType<typeof link>>) => {
        expect(res.status).toBe(404);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['x-robots-tag']).toBe('noindex, nofollow');
        return res.body;
      };
      const bodies = [
        await alike(await link()),
        await alike(await link('')),
        await alike(await link('wrong')),
        await alike(await link(token.slice(0, -1))),
        await alike(await link(first.deviceKey)),
        await alike(await link('x'.repeat(5000))),
      ];
      expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
      await link(token).expect(200);

      await api(owner).post(`/location-shares/${first.share.id}/stop`).expect(204);
      await alike(await link(token));

      const second = await startLink(owner);
      await link(second.linkToken).expect(200);
      const third = await startLink(owner); // replaces the second
      await alike(await link(second.linkToken));
      await link(third.linkToken).expect(200);

      await expire(third.share.id);
      await alike(await link(third.linkToken));

      const fourth = await startLink(owner);
      await ctx.prisma.user.update({ where: { id: owner.user.id }, data: { bannedAt: new Date() } });
      await alike(await link(fourth.linkToken));
      expect(await rowOf(fourth.share.id)).toBeNull();
    });

    it('the viewer list never carries a link token, a device key or a hash, and a login is not a link token', async () => {
      const { a, b, requestId } = await matched();
      const started = await startMatch(a, requestId);
      const body = JSON.stringify(await viewers(b, `requestId=${requestId}`));
      expect(body).not.toContain(started.deviceKey);
      expect(body).not.toMatch(/Hash|linkToken|deviceKey/);
      await ctx.http().get('/location-shares/link').set(bearer(b.accessToken)).expect(404);
    });
  });

  describe('privacy of logs', () => {
    it('never writes a coordinate, a device key or a link token to the console, including on 4xx and 410 paths', async () => {
      const written: string[] = [];
      const capture = (chunk: unknown) => written.push(String(chunk));
      const out = jest.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => (capture(chunk), true));
      const err = jest.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => (capture(chunk), true));
      try {
        const a = await user();
        const { share, deviceKey, linkToken } = await startLink(a);
        await point(share.id, deviceKey, { lat: 11.11111, lng: 22.22222 }).expect(204);
        await point(share.id, deviceKey, { lat: 99.99999 }).expect(400);
        await point(share.id, 'wrong-key-value').expect(410);
        await link(linkToken).expect(200);
        await link('wrong-token-value').expect(404);
        await api(a).post(`/location-shares/${share.id}/stop`).expect(204);
        await point(share.id, deviceKey, { lat: 33.33333, lng: 44.44444 }).expect(410);
        const text = written.join('');
        for (const secret of [deviceKey, linkToken!, 'wrong-key-value', 'wrong-token-value', '11.11111', '22.22222', '33.33333', '44.44444', '99.99999']) expect(text).not.toContain(secret);
      } finally {
        out.mockRestore();
        err.mockRestore();
      }
    });
  });
});
