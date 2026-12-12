import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginVerified, loginWithCompleteProfile, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

describe('requests, messages, phone sharing, notifications (e2e)', () => {
  let ctx: TestContext;
  let cities: { jaipur: number; manali: number };
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const make = (name: string, state: string) => ctx.prisma.city.create({ data: { name, state } }).then((c) => c.id);
    cities = { jaipur: await make('Jaipur', 'Rajasthan'), manali: await make('Manali', 'Himachal Pradesh') };
  });
  afterAll(() => ctx.app.close());

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
  });
  const postTrip = async (owner: Session, lookingFor = 'ANY') =>
    (
      await api(owner)
        .post('/trips')
        .send({ sourceCityId: cities.jaipur, destCityId: cities.manali, dateFrom: day(10), dateTo: day(15), mode: 'BUS', lookingFor })
        .expect(201)
    ).body.id as string;
  const sendRequest = (who: Session, tripId: string, body: object = {}) => api(who).post(`/trips/${tripId}/requests`).send(body);

  // An owner (woman) with an open trip, a sender (man), both verified.
  const pair = async (lookingFor = 'ANY') => {
    const owner = await loginVerified(ctx, { gender: 'FEMALE', name: 'Owner Asha' });
    const sender = await loginVerified(ctx, { gender: 'MALE', name: 'Sender Ravi' });
    const tripId = await postTrip(owner, lookingFor);
    return { owner, sender, tripId };
  };
  const accepted = async () => {
    const p = await pair();
    const requestId = (await sendRequest(p.sender, p.tripId).expect(201)).body.id as string;
    await api(p.owner).post(`/requests/${requestId}/accept`).expect(204);
    return { ...p, requestId };
  };

  describe('POST /trips/:id/requests', () => {
    it('answers 201 with the request, and the owner gets a REQUEST_RECEIVED notification', async () => {
      const { owner, sender, tripId } = await pair();

      const res = await sendRequest(sender, tripId, { message: 'Can I join?' }).expect(201);

      expect(res.body).toMatchObject({
        id: expect.any(String),
        status: 'PENDING',
        message: 'Can I join?',
        createdAt: expect.any(String),
        trip: { id: tripId, sourceCity: { name: 'Jaipur' }, destCity: { name: 'Manali' }, dateFrom: day(10), dateTo: day(15), mode: 'BUS' },
        otherUser: { id: owner.user.id, name: 'Owner Asha', gender: 'FEMALE', verified: true },
        unreadCount: 0,
      });
      const notifications = await api(owner).get('/notifications').expect(200);
      expect(notifications.body.unreadCount).toBe(1);
      expect(notifications.body.items[0]).toEqual({
        id: expect.any(String),
        type: 'REQUEST_RECEIVED',
        requestId: res.body.id,
        read: false,
        createdAt: expect.any(String),
        otherUser: { id: sender.user.id, name: 'Sender Ravi' },
      });
    });

    it('answers 403 "Verify your ID before sending requests" without a code field for a user who is not approved', async () => {
      const { tripId } = await pair();
      const unverified = await loginWithCompleteProfile(ctx, { gender: 'MALE' });

      const res = await sendRequest(unverified as Session, tripId).expect(403);

      expect(res.body.message).toBe('Verify your ID before sending requests');
      expect(res.body.code).toBeUndefined();
    });

    it('requires login, and rejects a message over 300 characters or unknown fields (400)', async () => {
      const { sender, tripId } = await pair();
      await ctx.http().post(`/trips/${tripId}/requests`).send({}).expect(401);
      await sendRequest(sender, tripId, { message: 'm'.repeat(301) }).expect(400);
      await sendRequest(sender, tripId, { status: 'ACCEPTED' }).expect(400);
      await sendRequest(sender, tripId, { message: 'm'.repeat(300) }).expect(201);
    });

    it('answers 404 when the matching rule hides the trip: a man cannot request a women-only trip, a woman can', async () => {
      const { owner, sender, tripId } = await pair('WOMEN');
      const woman = await loginVerified(ctx, { gender: 'FEMALE' });
      const other = await loginVerified(ctx, { gender: 'OTHER' });

      await sendRequest(sender, tripId).expect(404);
      await sendRequest(other, tripId).expect(404);
      await sendRequest(woman, tripId).expect(201);
      expect(await ctx.prisma.request.count({ where: { fromUserId: sender.user.id } })).toBe(0);
      expect(await ctx.prisma.notification.count({ where: { userId: owner.user.id } })).toBe(1);
    });

    it('lets a user with gender OTHER request only an ANY trip', async () => {
      const { tripId } = await pair('ANY');
      const other = await loginVerified(ctx, { gender: 'OTHER' });
      await sendRequest(other, tripId).expect(201);
    });

    it('answers 404 for an unknown trip, 400 for your own, closed or expired trip', async () => {
      const { owner, sender, tripId } = await pair();
      await sendRequest(sender, 'no-such-trip').expect(404);
      await sendRequest(owner, tripId).expect(400);

      await api(owner).post(`/trips/${tripId}/close`).expect(204);
      await sendRequest(sender, tripId).expect(400);

      const second = await postTrip(owner);
      await ctx.prisma.trip.update({ where: { id: second }, data: { dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-1)}T00:00:00Z`) } });
      await sendRequest(sender, second).expect(400);
    });

    it('answers 404 for a trip whose owner is banned or deleted, or blocked either way', async () => {
      const banned = await pair();
      await ctx.prisma.user.update({ where: { id: banned.owner.user.id }, data: { bannedAt: new Date() } });
      await sendRequest(banned.sender, banned.tripId).expect(404);

      const deleted = await pair();
      await ctx.prisma.user.update({ where: { id: deleted.owner.user.id }, data: { deletedAt: new Date() } });
      await sendRequest(deleted.sender, deleted.tripId).expect(404);

      const byOwner = await pair();
      await ctx.prisma.block.create({ data: { blockerId: byOwner.owner.user.id, blockedId: byOwner.sender.user.id } });
      await sendRequest(byOwner.sender, byOwner.tripId).expect(404);

      const bySender = await pair();
      await ctx.prisma.block.create({ data: { blockerId: bySender.sender.user.id, blockedId: bySender.owner.user.id } });
      await sendRequest(bySender.sender, bySender.tripId).expect(404);
    });

    it('allows one PENDING or ACCEPTED request per sender per trip (409), also in parallel, and a new one after decline or cancel', async () => {
      const { owner, sender, tripId } = await pair();

      const parallel = await Promise.all([sendRequest(sender, tripId), sendRequest(sender, tripId), sendRequest(sender, tripId)]);
      expect(parallel.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      const id = parallel.find((r) => r.status === 201)!.body.id;

      await api(owner).post(`/requests/${id}/decline`).expect(204);
      await ctx.prisma.request.updateMany({ where: { id }, data: { updatedAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000) } }); // the cooldown is over
      const again = await sendRequest(sender, tripId).expect(201);
      await sendRequest(sender, tripId).expect(409);
      await api(sender).post(`/requests/${again.body.id}/cancel`).expect(204);
      await sendRequest(sender, tripId).expect(201);
    });

    it('keeps a declined sender out of that trip for 7 days (409 with the date), but not out of other trips', async () => {
      const { owner, sender, tripId } = await pair();
      const otherTrip = await postTrip(owner);
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      await api(owner).post(`/requests/${id}/decline`).expect(204);

      const res = await sendRequest(sender, tripId).expect(409);

      expect(res.body.message).toBe(`You can request again after ${addDays(todayIST(), 7)}`);
      await sendRequest(sender, otherTrip).expect(201);
      await ctx.prisma.request.updateMany({ where: { id }, data: { updatedAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000) } });
      await sendRequest(sender, tripId).expect(409);
    });

    it('answers 429 after 20 requests in one Indian day, also when they arrive in parallel', async () => {
      const owner = await loginVerified(ctx, { gender: 'FEMALE' });
      const sender = await loginVerified(ctx, { gender: 'MALE' });
      const trips = await Promise.all(
        Array.from({ length: 25 }, () =>
          ctx.prisma.trip.create({
            data: {
              ownerId: owner.user.id,
              sourceCityId: cities.jaipur,
              destCityId: cities.manali,
              dateFrom: new Date(`${day(10)}T00:00:00Z`),
              dateTo: new Date(`${day(12)}T00:00:00Z`),
              mode: 'BUS',
              lookingFor: 'ANY',
            },
          }),
        ),
      );

      const results = await Promise.all(trips.map((trip) => sendRequest(sender, trip.id)));

      expect(results.filter((r) => r.status === 201)).toHaveLength(20);
      expect(results.filter((r) => r.status === 429)).toHaveLength(5);
      expect(await ctx.prisma.request.count({ where: { fromUserId: sender.user.id } })).toBe(20);
    });
  });

  describe('GET /requests and GET /requests/:id', () => {
    it('lists incoming and outgoing requests, newest first, with unreadCount', async () => {
      const owner = await loginVerified(ctx, { gender: 'FEMALE' });
      const first = await loginVerified(ctx, { gender: 'MALE', name: 'First' });
      const second = await loginVerified(ctx, { gender: 'MALE', name: 'Second' });
      const tripId = await postTrip(owner);
      const r1 = (await sendRequest(first, tripId).expect(201)).body.id;
      const r2 = (await sendRequest(second, tripId).expect(201)).body.id;

      const incoming = await api(owner).get('/requests?box=incoming').expect(200);
      expect(incoming.body.map((r: { id: string }) => r.id)).toEqual([r2, r1]);
      expect(incoming.body[0]).toEqual({
        id: r2,
        status: 'PENDING',
        message: null,
        createdAt: expect.any(String),
        trip: expect.objectContaining({ id: tripId }),
        otherUser: { id: second.user.id, name: 'Second', age: expect.any(Number), gender: 'MALE', photoUrl: expect.any(String), verified: true },
        unreadCount: 1,
      });
      expect(JSON.stringify(incoming.body)).not.toMatch(/phone|\+91/);

      const outgoing = await api(first).get('/requests?box=outgoing').expect(200);
      expect(outgoing.body).toHaveLength(1);
      expect(outgoing.body[0].otherUser.id).toBe(owner.user.id);
      expect((await api(first).get('/requests?box=incoming').expect(200)).body).toEqual([]);
    });

    it('answers 400 for a missing or unknown box, 401 without login', async () => {
      const user = await loginVerified(ctx);
      await api(user).get('/requests').expect(400);
      await api(user).get('/requests?box=all').expect(400);
      await ctx.http().get('/requests?box=incoming').expect(401);
    });

    it('leaves out requests where either side blocked the other', async () => {
      const { owner, sender, tripId } = await pair();
      await sendRequest(sender, tripId).expect(201);
      await ctx.prisma.block.create({ data: { blockerId: sender.user.id, blockedId: owner.user.id } });

      expect((await api(owner).get('/requests?box=incoming').expect(200)).body).toEqual([]);
      expect((await api(sender).get('/requests?box=outgoing').expect(200)).body).toEqual([]);
    });

    it('shows a request to its two participants only (404 for anyone else, also for a blocked pair)', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      const stranger = await loginVerified(ctx);

      await api(owner).get(`/requests/${id}`).expect(200);
      const mine = await api(sender).get(`/requests/${id}`).expect(200);
      expect(mine.body).toMatchObject({ id, phoneSharedByMe: false, phoneSharedByOther: false, otherPhone: null });
      await api(stranger).get(`/requests/${id}`).expect(404);
      await api(sender).get('/requests/no-such-id').expect(404);

      await ctx.prisma.block.create({ data: { blockerId: owner.user.id, blockedId: sender.user.id } });
      await api(sender).get(`/requests/${id}`).expect(404);
    });
  });

  describe('accept, decline, cancel', () => {
    it('accept: owner only, PENDING only, notifies the sender; a second accept is 409', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      const stranger = await loginVerified(ctx);

      await api(sender).post(`/requests/${id}/accept`).expect(403);
      await api(stranger).post(`/requests/${id}/accept`).expect(404);
      await api(owner).post(`/requests/${id}/accept`).expect(204);
      await api(owner).post(`/requests/${id}/accept`).expect(409);
      await api(owner).post(`/requests/${id}/decline`).expect(409);

      expect((await api(sender).get(`/requests/${id}`)).body.status).toBe('ACCEPTED');
      const notifications = (await api(sender).get('/notifications').expect(200)).body;
      expect(notifications.items[0]).toMatchObject({ type: 'REQUEST_ACCEPTED', requestId: id, otherUser: { id: owner.user.id } });
    });

    it('accept: 409 "This request is no longer available" when the sender was banned meanwhile', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      await ctx.prisma.user.update({ where: { id: sender.user.id }, data: { bannedAt: new Date() } });

      const res = await api(owner).post(`/requests/${id}/accept`).expect(409);

      expect(res.body.message).toBe('This request is no longer available');
      expect((await ctx.prisma.request.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    });

    it('accept: 403 "Verify your ID before accepting" when the owner is not (or no longer) approved', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      await ctx.prisma.user.update({ where: { id: owner.user.id }, data: { verificationStatus: 'PENDING' } });

      const res = await api(owner).post(`/requests/${id}/accept`).expect(403);

      expect(res.body.message).toBe('Verify your ID before accepting');
      expect((await ctx.prisma.request.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
    });

    it('decline: owner only, PENDING only; no notification is sent', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;

      await api(sender).post(`/requests/${id}/decline`).expect(403);
      await api(owner).post(`/requests/${id}/decline`).expect(204);
      await api(owner).post(`/requests/${id}/decline`).expect(409);
      await api(sender).post(`/requests/${id}/cancel`).expect(409);
      expect((await api(sender).get('/notifications').expect(200)).body.items).toEqual([]);
    });

    it('cancel: sender only, from PENDING or ACCEPTED, then it is final', async () => {
      const { owner, sender, requestId } = await accepted();

      await api(owner).post(`/requests/${requestId}/cancel`).expect(403);
      await api(sender).post(`/requests/${requestId}/cancel`).expect(204);
      await api(sender).post(`/requests/${requestId}/cancel`).expect(409);
      await api(owner).post(`/requests/${requestId}/accept`).expect(409);
      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
    });

    it('lets only one of an accept and a decline at the same time win', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;

      const results = await Promise.all([api(owner).post(`/requests/${id}/accept`), api(owner).post(`/requests/${id}/decline`)]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      const status = (await ctx.prisma.request.findUniqueOrThrow({ where: { id } })).status;
      expect(await ctx.prisma.notification.count({ where: { userId: sender.user.id, type: 'REQUEST_ACCEPTED' } })).toBe(status === 'ACCEPTED' ? 1 : 0);
    });
  });

  describe('messages', () => {
    it('chat is closed until the request is accepted (403), and strangers get 404', async () => {
      const { owner, sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      const stranger = await loginVerified(ctx);

      await api(sender).post(`/requests/${id}/messages`).send({ body: 'hi' }).expect(403);
      await api(owner).get(`/requests/${id}/messages`).expect(403);
      await api(stranger).post(`/requests/${id}/messages`).send({ body: 'hi' }).expect(404);
      await api(stranger).get(`/requests/${id}/messages`).expect(404);
      await ctx.http().get(`/requests/${id}/messages`).expect(401);
    });

    it('sends a message (201) and both sides read the same oldest-to-newest history', async () => {
      const { owner, sender, requestId } = await accepted();

      const sent = await api(sender).post(`/requests/${requestId}/messages`).send({ body: '  Hello!  ' }).expect(201);
      await api(owner).post(`/requests/${requestId}/messages`).send({ body: 'Hi back' }).expect(201);

      expect(sent.body).toEqual({ id: expect.any(String), senderId: sender.user.id, body: 'Hello!', deleted: false, createdAt: expect.any(String) });
      const asOwner = await api(owner).get(`/requests/${requestId}/messages`).expect(200);
      const asSender = await api(sender).get(`/requests/${requestId}/messages`).expect(200);
      expect(asOwner.body.map((m: { body: string }) => m.body)).toEqual(['Hello!', 'Hi back']);
      expect(asSender.body).toEqual(asOwner.body);
    });

    it('validates the body: 1-2000 characters, trimmed, no extra fields (400)', async () => {
      const { sender, requestId } = await accepted();
      const post = (body: object) => api(sender).post(`/requests/${requestId}/messages`).send(body);

      await post({}).expect(400);
      await post({ body: '' }).expect(400);
      await post({ body: '   ' }).expect(400);
      await post({ body: 'x'.repeat(2001) }).expect(400);
      await post({ body: 'hi', senderId: 'x' }).expect(400);
      await post({ body: 'x'.repeat(2000) }).expect(201);
    });

    it('pages with before and limit, oldest to newest inside each page', async () => {
      const { sender, requestId } = await accepted();
      const base = Date.now() - 60_000;
      await ctx.prisma.message.createMany({
        data: Array.from({ length: 7 }, (_, i) => ({ requestId, senderId: sender.user.id, body: `m${i}`, createdAt: new Date(base + i * 1000) })),
      });

      const latest = (await api(sender).get(`/requests/${requestId}/messages?limit=3`).expect(200)).body;
      expect(latest.map((m: { body: string }) => m.body)).toEqual(['m4', 'm5', 'm6']);
      const older = (await api(sender).get(`/requests/${requestId}/messages?limit=3&before=${latest[0].id}`).expect(200)).body;
      expect(older.map((m: { body: string }) => m.body)).toEqual(['m1', 'm2', 'm3']);
      const oldest = (await api(sender).get(`/requests/${requestId}/messages?before=${older[0].id}`).expect(200)).body;
      expect(oldest.map((m: { body: string }) => m.body)).toEqual(['m0']);
      expect((await api(sender).get(`/requests/${requestId}/messages`).expect(200)).body).toHaveLength(7);
      await api(sender).get(`/requests/${requestId}/messages?limit=0`).expect(400);
      await api(sender).get(`/requests/${requestId}/messages?limit=101`).expect(400);
    });

    it('answers 400 when before names a message of another request', async () => {
      const first = await accepted();
      const second = await accepted();
      const foreign = (await api(second.sender).post(`/requests/${second.requestId}/messages`).send({ body: 'x' }).expect(201)).body.id;

      await api(first.sender).get(`/requests/${first.requestId}/messages?before=${foreign}`).expect(400);
    });

    it('makes one MESSAGE notification per unread stretch, and reading the messages marks it read', async () => {
      const { owner, sender, requestId } = await accepted();
      const messagesOf = (who: Session) => ctx.prisma.notification.findMany({ where: { userId: who.user.id, type: 'MESSAGE', requestId } });

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'one' }).expect(201);
      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'two' }).expect(201);
      expect(await messagesOf(owner)).toHaveLength(1);
      expect(await messagesOf(sender)).toHaveLength(0);
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(2); // REQUEST_RECEIVED + MESSAGE

      await api(owner).get(`/requests/${requestId}/messages`).expect(200);
      expect((await messagesOf(owner))[0].read).toBe(true);
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(1);

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'three' }).expect(201);
      expect(await messagesOf(owner)).toHaveLength(2);
    });

    it('answers 429 for the 31st message within a minute, also in parallel', async () => {
      const { sender, requestId } = await accepted();

      const results = await Promise.all(
        Array.from({ length: 34 }, (_, i) => api(sender).post(`/requests/${requestId}/messages`).send({ body: `m${i}` })),
      );

      expect(results.filter((r) => r.status === 201)).toHaveLength(30);
      expect(results.filter((r) => r.status === 429)).toHaveLength(4);
    });

    it('answers 403 once either side blocked the other', async () => {
      const { owner, sender, requestId } = await accepted();
      await ctx.prisma.block.create({ data: { blockerId: owner.user.id, blockedId: sender.user.id } });

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
      await api(owner).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
    });
  });

  describe('POST /requests/:id/share-phone', () => {
    it('shows the other number only to a side whose counterpart shared it, and shares can be withdrawn', async () => {
      const { owner, sender, requestId } = await accepted();
      const view = async (who: Session) => (await api(who).get(`/requests/${requestId}`).expect(200)).body;

      await api(sender).post(`/requests/${requestId}/share-phone`).send({ share: true }).expect(204);
      expect(await view(sender)).toMatchObject({ phoneSharedByMe: true, phoneSharedByOther: false, otherPhone: null });
      expect(await view(owner)).toMatchObject({ phoneSharedByMe: false, phoneSharedByOther: true, otherPhone: sender.phone });

      await api(owner).post(`/requests/${requestId}/share-phone`).send({ share: true }).expect(204);
      expect(await view(sender)).toMatchObject({ otherPhone: owner.phone });

      await api(sender).post(`/requests/${requestId}/share-phone`).send({ share: false }).expect(204);
      expect(await view(owner)).toMatchObject({ phoneSharedByOther: false, otherPhone: null });
      expect((await view(sender)).otherPhone).toBe(owner.phone);
    });

    it('never shows a phone in lists, and not after the request is cancelled', async () => {
      const { owner, sender, requestId } = await accepted();
      await api(sender).post(`/requests/${requestId}/share-phone`).send({ share: true }).expect(204);

      expect(JSON.stringify((await api(owner).get('/requests?box=incoming')).body)).not.toContain(sender.phone);
      await api(sender).post(`/requests/${requestId}/cancel`).expect(204);
      expect((await api(owner).get(`/requests/${requestId}`)).body.otherPhone).toBeNull();
    });

    it('answers 403 before acceptance, 404 for strangers, 400 for a non-boolean', async () => {
      const { sender, tripId } = await pair();
      const id = (await sendRequest(sender, tripId).expect(201)).body.id;
      const stranger = await loginVerified(ctx);

      await api(sender).post(`/requests/${id}/share-phone`).send({ share: true }).expect(403);
      await api(stranger).post(`/requests/${id}/share-phone`).send({ share: true }).expect(404);
      await api(sender).post(`/requests/${id}/share-phone`).send({ share: 'yes' }).expect(400);
      await api(sender).post(`/requests/${id}/share-phone`).send({}).expect(400);
    });
  });

  describe('notifications', () => {
    it('returns the latest 50 with the other user, and read-all clears the unread count', async () => {
      const { owner, sender, requestId } = await accepted();
      await ctx.prisma.notification.createMany({
        data: Array.from({ length: 55 }, () => ({ userId: owner.user.id, type: 'MESSAGE' as const, requestId })),
      });

      const res = await api(owner).get('/notifications').expect(200);

      expect(res.body.items).toHaveLength(50);
      expect(res.body.unreadCount).toBe(56);
      expect(res.body.items[0].otherUser).toEqual({ id: sender.user.id, name: 'Sender Ravi' });

      await api(owner).post('/notifications/read-all').expect(204);
      const after = await api(owner).get('/notifications').expect(200);
      expect(after.body.unreadCount).toBe(0);
      expect(after.body.items.every((n: { read: boolean }) => n.read)).toBe(true);
    });

    it('does not touch another user\'s notifications, requires login, and hides notifications of blocked pairs', async () => {
      const { owner, sender } = await accepted();
      await api(sender).post('/notifications/read-all').expect(204);
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(1);
      await ctx.http().get('/notifications').expect(401);

      await ctx.prisma.block.create({ data: { blockerId: owner.user.id, blockedId: sender.user.id } });
      const hidden = await api(owner).get('/notifications').expect(200);
      expect(hidden.body).toEqual({ items: [], unreadCount: 0 });
    });
  });

  it('refuses a banned user on every request route (403 ACCOUNT_SUSPENDED)', async () => {
    const { sender, requestId } = await accepted();
    await ctx.prisma.user.update({ where: { id: sender.user.id }, data: { bannedAt: new Date() } });

    for (const res of [
      await api(sender).get('/requests?box=outgoing'),
      await api(sender).get(`/requests/${requestId}/messages`),
      await api(sender).get('/notifications'),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    }
  });

  it('refuses a login-less token for a deleted user (401)', async () => {
    const user = await login(ctx);
    await ctx.prisma.user.update({ where: { id: user.user.id }, data: { deletedAt: new Date() } });
    await api(user).get('/requests?box=incoming').expect(401);
  });
});
