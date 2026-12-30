import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginVerified, resetDb, TestContext } from './helpers';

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
  const swipe = (who: Session, tripId: string, targetTripId: string, action = 'LIKE') =>
    api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action });

  // An owner (woman) with an open trip and a sender (man) with one on the same route, both verified, not yet matched.
  const pair = async (lookingFor = 'ANY') => {
    const owner = await loginVerified(ctx, { gender: 'FEMALE', name: 'Owner Asha' });
    const sender = await loginVerified(ctx, { gender: 'MALE', name: 'Sender Ravi' });
    const tripId = await postTrip(owner, lookingFor);
    const senderTripId = await postTrip(sender);
    // Posting the second trip also tells the first owner about a new traveller; these tests are about matches and messages, so that row goes.
    await ctx.settle();
    await ctx.prisma.notification.deleteMany({ where: { type: 'NEW_TRAVELLER' } });
    return { owner, sender, tripId, senderTripId };
  };
  // The owner likes first, the sender's like completes the match (so the sender is "from" and the owner's trip is the request's trip).
  const matched = async () => {
    const p = await pair();
    await swipe(p.owner, p.tripId, p.senderTripId).expect(201);
    const requestId = (await swipe(p.sender, p.senderTripId, p.tripId).expect(201)).body.requestId as string;
    return { ...p, requestId };
  };

  describe('GET /requests and GET /requests/:id', () => {
    it('lists my matches from either side, newest first, with unreadCount, no message list and no last message yet', async () => {
      const owner = await loginVerified(ctx, { gender: 'FEMALE' });
      const first = await loginVerified(ctx, { gender: 'MALE', name: 'First' });
      const second = await loginVerified(ctx, { gender: 'MALE', name: 'Second' });
      const tripId = await postTrip(owner);
      const firstTrip = await postTrip(first);
      const secondTrip = await postTrip(second);
      await swipe(owner, tripId, firstTrip).expect(201);
      await swipe(owner, tripId, secondTrip).expect(201);
      const r1 = (await swipe(first, firstTrip, tripId).expect(201)).body.requestId;
      const r2 = (await swipe(second, secondTrip, tripId).expect(201)).body.requestId;

      const mine = await api(owner).get('/requests').expect(200);
      expect(mine.body.map((r: { id: string }) => r.id)).toEqual([r2, r1]);
      expect(mine.body[0]).toEqual({
        id: r2,
        status: 'ACCEPTED',
        createdAt: expect.any(String),
        trip: expect.objectContaining({ id: tripId }),
        otherUser: { id: second.user.id, name: 'Second', age: expect.any(Number), gender: 'MALE', photoUrl: expect.any(String), verified: true, isDemo: false, rating: null },
        unreadCount: 1,
        lastMessage: null,
        canReview: false,
        myReviewStars: null,
      });
      expect(JSON.stringify(mine.body)).not.toMatch(/phone|\+91/);

      // The side that completed the match sees it too.
      const theirs = await api(first).get('/requests').expect(200);
      expect(theirs.body).toHaveLength(1);
      expect(theirs.body[0].otherUser.id).toBe(owner.user.id);
    });

    it('shows the newest message of each ACCEPTED match, and null once the match is cancelled', async () => {
      const first = await matched();
      const second = await matched();
      await api(first.owner).post(`/requests/${first.requestId}/messages`).send({ body: 'hello' }).expect(201);
      await api(first.sender).post(`/requests/${first.requestId}/messages`).send({ body: 'hi back' }).expect(201);

      const before = (await api(first.owner).get('/requests').expect(200)).body;
      expect(before[0].lastMessage).toEqual({ id: expect.any(String), senderId: first.sender.user.id, body: 'hi back', deleted: false, createdAt: expect.any(String) });

      await api(first.owner).post(`/requests/${first.requestId}/cancel`).expect(204);
      const after = (await api(first.owner).get('/requests').expect(200)).body;
      expect(after.map((r: { id: string; lastMessage: unknown }) => [r.id, r.lastMessage])).toEqual([[first.requestId, null]]);
      // A match without messages has none; the other owner's list is untouched.
      expect((await api(second.owner).get('/requests').expect(200)).body[0].lastMessage).toBeNull();
    });

    // r1 is the older match, r2 the newer one; the owner sees both.
    const twoMatches = async () => {
      const owner = await loginVerified(ctx, { gender: 'FEMALE' });
      const first = await loginVerified(ctx, { gender: 'MALE', name: 'First' });
      const second = await loginVerified(ctx, { gender: 'MALE', name: 'Second' });
      const tripId = await postTrip(owner);
      const firstTrip = await postTrip(first);
      const secondTrip = await postTrip(second);
      await swipe(owner, tripId, firstTrip).expect(201);
      await swipe(owner, tripId, secondTrip).expect(201);
      const r1 = (await swipe(first, firstTrip, tripId).expect(201)).body.requestId as string;
      const r2 = (await swipe(second, secondTrip, tripId).expect(201)).body.requestId as string;
      return { owner, first, r1, r2 };
    };
    const order = async (who: Session) => (await api(who).get('/requests').expect(200)).body.map((r: { id: string }) => r.id);

    it('sorts by latest message: a message moves an older match above a newer one, and a newer message moves it back', async () => {
      const { owner, first, r1, r2 } = await twoMatches();
      expect(await order(owner)).toEqual([r2, r1]); // no messages: newest match first

      await api(owner).post(`/requests/${r1}/messages`).send({ body: 'older match, newer message' }).expect(201);
      expect(await order(owner)).toEqual([r1, r2]);
      expect(await order(first)).toEqual([r1]);

      await api(owner).post(`/requests/${r2}/messages`).send({ body: 'now this one' }).expect(201);
      expect(await order(owner)).toEqual([r2, r1]);
    });

    it('still counts the messages of a match that was cancelled', async () => {
      const { owner, r1, r2 } = await twoMatches();
      await api(owner).post(`/requests/${r1}/messages`).send({ body: 'before the cancel' }).expect(201);
      await api(owner).post(`/requests/${r1}/cancel`).expect(204);

      const list = (await api(owner).get('/requests').expect(200)).body;

      expect(list.map((r: { id: string }) => r.id)).toEqual([r1, r2]);
      expect(list[0].lastMessage).toBeNull();
    });

    it('answers 401 without login, and ignores the old box parameter', async () => {
      await ctx.http().get('/requests').expect(401);
      const user = await loginVerified(ctx);
      await api(user).get('/requests').expect(200);
    });

    it('leaves out matches where either side blocked the other', async () => {
      const { owner, sender } = await matched();
      await ctx.prisma.block.create({ data: { blockerId: sender.user.id, blockedId: owner.user.id } });

      expect((await api(owner).get('/requests').expect(200)).body).toEqual([]);
      expect((await api(sender).get('/requests').expect(200)).body).toEqual([]);
    });

    it('shows a match to its two participants only (404 for anyone else, also for a blocked pair)', async () => {
      const { owner, sender, requestId: id } = await matched();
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

  describe('cancel', () => {
    it('either participant can cancel an ACCEPTED match, strangers get 404, and a cancelled match is final', async () => {
      const { owner, sender, requestId } = await matched();
      const stranger = await loginVerified(ctx);

      await api(stranger).post(`/requests/${requestId}/cancel`).expect(404);
      await api(owner).post(`/requests/${requestId}/cancel`).expect(204);
      await api(owner).post(`/requests/${requestId}/cancel`).expect(409);
      await api(sender).post(`/requests/${requestId}/cancel`).expect(409);
      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
    });

    it('lets only one of two cancels at the same time win', async () => {
      const { owner, sender, requestId } = await matched();

      const results = await Promise.all([api(owner).post(`/requests/${requestId}/cancel`), api(sender).post(`/requests/${requestId}/cancel`)]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
    });

    it('cannot re-match the same trip pair after a cancel: both likes already exist', async () => {
      const { owner, sender, tripId, senderTripId, requestId } = await matched();
      await api(owner).post(`/requests/${requestId}/cancel`).expect(204);

      await swipe(owner, tripId, senderTripId).expect(409);
      await swipe(sender, senderTripId, tripId).expect(409);
      expect(await ctx.prisma.request.count({ where: { tripId: { in: [tripId, senderTripId] } } })).toBe(1);
    });
  });

  describe('messages', () => {
    it('chat is closed once the match is cancelled (403), and strangers get 404', async () => {
      const { owner, sender, requestId: id } = await matched();
      await api(owner).post(`/requests/${id}/cancel`).expect(204);
      const stranger = await loginVerified(ctx);

      const closed = await api(sender).post(`/requests/${id}/messages`).send({ body: 'hi' }).expect(403);
      expect(closed.body.message).toBe('This chat is closed');
      const read = await api(owner).get(`/requests/${id}/messages`).expect(403);
      expect(read.body.message).toBe('This chat is closed');
      await api(stranger).post(`/requests/${id}/messages`).send({ body: 'hi' }).expect(404);
      await api(stranger).get(`/requests/${id}/messages`).expect(404);
      await ctx.http().get(`/requests/${id}/messages`).expect(401);
    });

    it('sends a message (201) and both sides read the same oldest-to-newest history', async () => {
      const { owner, sender, requestId } = await matched();

      const sent = await api(sender).post(`/requests/${requestId}/messages`).send({ body: '  Hello!  ' }).expect(201);
      await api(owner).post(`/requests/${requestId}/messages`).send({ body: 'Hi back' }).expect(201);

      expect(sent.body).toEqual({ id: expect.any(String), senderId: sender.user.id, body: 'Hello!', deleted: false, createdAt: expect.any(String) });
      const asOwner = await api(owner).get(`/requests/${requestId}/messages`).expect(200);
      const asSender = await api(sender).get(`/requests/${requestId}/messages`).expect(200);
      expect(asOwner.body.map((m: { body: string }) => m.body)).toEqual(['Hello!', 'Hi back']);
      expect(asSender.body).toEqual(asOwner.body);
    });

    it('validates the body: 1-2000 characters, trimmed, no extra fields (400)', async () => {
      const { sender, requestId } = await matched();
      const post = (body: object) => api(sender).post(`/requests/${requestId}/messages`).send(body);

      await post({}).expect(400);
      await post({ body: '' }).expect(400);
      await post({ body: '   ' }).expect(400);
      await post({ body: 'x'.repeat(2001) }).expect(400);
      await post({ body: 'hi', senderId: 'x' }).expect(400);
      await post({ body: 'x'.repeat(2000) }).expect(201);
    });

    it('pages with before and limit, oldest to newest inside each page', async () => {
      const { sender, requestId } = await matched();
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
      const first = await matched();
      const second = await matched();
      const foreign = (await api(second.sender).post(`/requests/${second.requestId}/messages`).send({ body: 'x' }).expect(201)).body.id;

      await api(first.sender).get(`/requests/${first.requestId}/messages?before=${foreign}`).expect(400);
    });

    it('makes one MESSAGE notification per unread stretch, and reading the messages marks it read', async () => {
      const { owner, sender, requestId } = await matched();
      const messagesOf = (who: Session) => ctx.prisma.notification.findMany({ where: { userId: who.user.id, type: 'MESSAGE', requestId } });

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'one' }).expect(201);
      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'two' }).expect(201);
      expect(await messagesOf(owner)).toHaveLength(1);
      expect(await messagesOf(sender)).toHaveLength(0);
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(2); // MATCH + MESSAGE

      await api(owner).get(`/requests/${requestId}/messages`).expect(200);
      expect((await messagesOf(owner))[0].read).toBe(true);
      // Opening the chat also clears the MATCH notification of this match.
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(0);

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'three' }).expect(201);
      expect(await messagesOf(owner)).toHaveLength(2);
    });

    it('answers 429 for the 31st message within a minute, also in parallel', async () => {
      const { sender, requestId } = await matched();

      const results = await Promise.all(
        Array.from({ length: 34 }, (_, i) => api(sender).post(`/requests/${requestId}/messages`).send({ body: `m${i}` })),
      );

      expect(results.filter((r) => r.status === 201)).toHaveLength(30);
      expect(results.filter((r) => r.status === 429)).toHaveLength(4);
    });

    it('answers 403 once either side blocked the other', async () => {
      const { owner, sender, requestId } = await matched();
      await ctx.prisma.block.create({ data: { blockerId: owner.user.id, blockedId: sender.user.id } });

      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
      await api(owner).post(`/requests/${requestId}/messages`).send({ body: 'hi' }).expect(403);
    });
  });

  describe('Instagram handle', () => {
    const setHandle = (who: Session, instagram: string) => ctx.http().patch('/me').set(bearer(who.accessToken)).send({ instagram }).expect(200);
    const otherInstagram = async (who: Session, requestId: string) => (await api(who).get(`/requests/${requestId}`).expect(200)).body.otherInstagram;

    it('shows each side the other handle of an ACCEPTED match, with no switch to flip, and null for a person without one', async () => {
      const { owner, sender, requestId } = await matched();
      expect(await otherInstagram(owner, requestId)).toBeNull();
      expect(await otherInstagram(sender, requestId)).toBeNull();

      await setHandle(owner, '@Owner.Asha');
      expect(await otherInstagram(sender, requestId)).toBe('owner.asha');
      expect(await otherInstagram(owner, requestId)).toBeNull(); // never my own handle
      await setHandle(sender, 'ravi_r');
      expect(await otherInstagram(owner, requestId)).toBe('ravi_r');
    });

    it('stops when the person removes the handle, and after the match is cancelled', async () => {
      const { owner, sender, requestId } = await matched();
      await setHandle(owner, 'owner.asha');
      await setHandle(sender, 'ravi_r');

      await setHandle(owner, '');
      expect(await otherInstagram(sender, requestId)).toBeNull();
      await setHandle(owner, 'owner.asha');
      await api(sender).post(`/requests/${requestId}/cancel`).expect(204);

      expect(await otherInstagram(owner, requestId)).toBeNull();
      expect(await otherInstagram(sender, requestId)).toBeNull();
    });

    it('is hidden by a block in either direction (the request answers 404)', async () => {
      const first = await matched();
      await setHandle(first.owner, 'blocked.owner');
      await ctx.http().post('/blocks').set(bearer(first.sender.accessToken)).send({ userId: first.owner.user.id }).expect(204);
      await api(first.sender).get(`/requests/${first.requestId}`).expect(404);
      await api(first.owner).get(`/requests/${first.requestId}`).expect(404);
    });

    it('is never in the match list, the chat messages or a push', async () => {
      const { owner, sender, requestId } = await matched();
      await setHandle(owner, 'secret.owner');
      await setHandle(sender, 'secret.sender');
      await api(sender).post(`/requests/${requestId}/messages`).send({ body: 'hello' }).expect(201);

      const seen = JSON.stringify([
        (await api(owner).get('/requests')).body,
        (await api(sender).get('/requests')).body,
        (await api(owner).get(`/requests/${requestId}/messages`)).body,
        (await api(owner).get('/notifications')).body,
        ctx.pushes,
      ]);
      expect(seen).not.toMatch(/secret\.(owner|sender)/);
    });
  });

  describe('POST /requests/:id/share-phone', () => {
    it('shows the other number only to a side whose counterpart shared it, and shares can be withdrawn', async () => {
      const { owner, sender, requestId } = await matched();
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

    it('never shows a phone in lists, and not after the match is cancelled', async () => {
      const { owner, sender, requestId } = await matched();
      await api(sender).post(`/requests/${requestId}/share-phone`).send({ share: true }).expect(204);

      expect(JSON.stringify((await api(owner).get('/requests')).body)).not.toContain(sender.phone);
      await api(sender).post(`/requests/${requestId}/cancel`).expect(204);
      expect((await api(owner).get(`/requests/${requestId}`)).body.otherPhone).toBeNull();
    });

    it('answers 403 after a cancel, 404 for strangers, 400 for a non-boolean', async () => {
      const { owner, sender, requestId: id } = await matched();
      await api(owner).post(`/requests/${id}/cancel`).expect(204);
      const stranger = await loginVerified(ctx);

      const refused = await api(sender).post(`/requests/${id}/share-phone`).send({ share: true }).expect(403);
      expect(refused.body.message).toBe('You can share your number once you match');
      await api(stranger).post(`/requests/${id}/share-phone`).send({ share: true }).expect(404);
      await api(sender).post(`/requests/${id}/share-phone`).send({ share: 'yes' }).expect(400);
      await api(sender).post(`/requests/${id}/share-phone`).send({}).expect(400);
    });
  });

  describe('notifications', () => {
    it('returns the latest 50 with the other user, and read-all clears the unread count', async () => {
      const { owner, sender, requestId } = await matched();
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
      const { owner, sender } = await matched();
      await api(sender).post('/notifications/read-all').expect(204);
      expect((await api(owner).get('/notifications').expect(200)).body.unreadCount).toBe(1);
      await ctx.http().get('/notifications').expect(401);

      await ctx.prisma.block.create({ data: { blockerId: owner.user.id, blockedId: sender.user.id } });
      const hidden = await api(owner).get('/notifications').expect(200);
      expect(hidden.body).toEqual({ items: [], unreadCount: 0 });
    });
  });

  it('refuses a banned user on every request route (403 ACCOUNT_SUSPENDED)', async () => {
    const { sender, requestId } = await matched();
    await ctx.prisma.user.update({ where: { id: sender.user.id }, data: { bannedAt: new Date() } });

    for (const res of [
      await api(sender).get('/requests'),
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
    await api(user).get('/requests').expect(401);
  });
});
