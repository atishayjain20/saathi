import { bearer, createTestApp, login, loginAsAdmin, loginVerified, loginWithCompleteProfile, resetDb, submitIdForReview, TestContext } from './helpers';
import { addDays, todayIST } from '../src/trips/dates';
import { PushService } from '../src/push/push.service';

type Session = Awaited<ReturnType<typeof login>>;

const web = (n: number | string, overrides = {}) => ({
  kind: 'WEB',
  endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`,
  p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  auth: 'tBHItJI5svbpez7KI4CCXg',
  ...overrides,
});

describe('push (e2e)', () => {
  let ctx: TestContext;
  let route: { sourceCityId: number; destCityId: number };
  const day = (offset: number) => addDays(todayIST(), offset);
  const as = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const register = (who: Session, body: object) => as(who).post('/push/subscriptions').send(body);
  const rows = (userId?: string) => ctx.prisma.pushSubscription.findMany({ where: userId ? { userId } : {}, orderBy: { createdAt: 'asc' } });

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
  });
  afterAll(() => ctx.app.close());
  beforeEach(() => {
    ctx.pushes.length = 0;
  });

  describe('GET /push/config', () => {
    it('needs a login, and says push is off while no VAPID or FCM variable is set', async () => {
      await ctx.http().get('/push/config').expect(401);
      const user = await login(ctx);
      const res = await as(user).get('/push/config').expect(200);
      expect(res.body).toEqual({ webPushKey: null, fcm: false });
    });
  });

  describe('POST and DELETE /push/subscriptions', () => {
    it('needs a login', async () => {
      await ctx.http().post('/push/subscriptions').send(web(1)).expect(401);
      await ctx.http().delete('/push/subscriptions').send({ endpoint: 'x' }).expect(401);
    });

    it('stores a web subscription for the caller (204), and registering again does not duplicate it', async () => {
      const user = await login(ctx);
      await register(user, web('dup')).expect(204);
      const first = (await rows(user.user.id))[0];
      await register(user, web('dup')).expect(204);

      const after = await rows(user.user.id);
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ kind: 'WEB', endpoint: web('dup').endpoint, p256dh: web(1).p256dh, auth: web(1).auth });
      expect(after[0].lastSeenAt.getTime()).toBeGreaterThanOrEqual(first.lastSeenAt.getTime());
    });

    it('stores an FCM token without keys', async () => {
      const user = await login(ctx);
      const token = 'fcm-token-abcdefghijklmnop:APA91bF';
      await register(user, { kind: 'FCM', endpoint: token }).expect(204);
      expect(await rows(user.user.id)).toMatchObject([{ kind: 'FCM', endpoint: token, p256dh: null, auth: null }]);
    });

    it.each([
      ['an http endpoint', web('x', { endpoint: 'http://fcm.googleapis.com/x' })],
      ['the cloud metadata address', web('x', { endpoint: 'https://169.254.169.254/latest/meta-data' })],
      ['an arbitrary host', web('x', { endpoint: 'https://evil.example/x' })],
      ['a look-alike host', web('x', { endpoint: 'https://fcm.googleapis.com.evil.example/x' })],
      ['a web subscription without keys', { kind: 'WEB', endpoint: 'https://fcm.googleapis.com/x' }],
      ['an unknown kind', { kind: 'SMS', endpoint: 'https://fcm.googleapis.com/x' }],
      ['an unknown field', web('x', { userId: 'someone' })],
    ])('rejects %s with 400 and stores nothing', async (_name, body) => {
      const user = await login(ctx);
      await register(user, body).expect(400);
      expect(await rows(user.user.id)).toHaveLength(0);
    });

    it('moves a device to whoever registered it last (shared phone or browser)', async () => {
      const a = await login(ctx);
      const b = await login(ctx);
      await register(a, web('shared')).expect(204);
      await register(b, web('shared')).expect(204);

      expect(await rows(a.user.id)).toHaveLength(0);
      expect(await rows(b.user.id)).toHaveLength(1);
    });

    it('keeps at most the 10 most recently seen devices of a user', async () => {
      const user = await login(ctx);
      for (let n = 1; n <= 10; n++) {
        await register(user, web(`cap-${n}`)).expect(204);
        // Older devices were seen earlier.
        await ctx.prisma.pushSubscription.updateMany({
          where: { endpoint: web(`cap-${n}`).endpoint },
          data: { lastSeenAt: new Date(Date.now() - (11 - n) * 60_000) },
        });
      }
      await register(user, web('cap-11')).expect(204);

      const endpoints = (await rows(user.user.id)).map((row) => row.endpoint);
      expect(endpoints).toHaveLength(10);
      expect(endpoints).not.toContain(web('cap-1').endpoint);
      expect(endpoints).toContain(web('cap-11').endpoint);
    });

    it('deletes the caller\'s own device (204) and leaves another user\'s device with the same endpoint alone', async () => {
      const owner = await login(ctx);
      const other = await login(ctx);
      await register(owner, web('mine')).expect(204);

      await as(other).delete('/push/subscriptions').send({ endpoint: web('mine').endpoint }).expect(204);
      expect(await rows(owner.user.id)).toHaveLength(1);

      await as(owner).delete('/push/subscriptions').send({ endpoint: web('mine').endpoint }).expect(204);
      expect(await rows(owner.user.id)).toHaveLength(0);
    });
  });

  describe('POST /push/test', () => {
    const TEST_PUSH = { title: 'Saathi test notification', body: 'Notifications work on this device.', url: 'settings', tag: 'push-test' };
    let configured: jest.SpyInstance;
    afterEach(() => configured?.mockRestore());
    // The test app has no VAPID or FCM variable, so pretend one is set.
    const withWebPush = () => (configured = jest.spyOn(ctx.app.get(PushService), 'config').mockReturnValue({ webPushKey: 'key', fcm: false }));

    it('needs a login', async () => {
      await ctx.http().post('/push/test').expect(401);
    });

    it('answers 409 and sends nothing while the server has neither VAPID nor FCM', async () => {
      const user = await login(ctx);
      await register(user, web('test-off')).expect(204);
      const res = await as(user).post('/push/test').expect(409);
      expect(res.body.message).toBe('Push notifications are not set up yet');
      expect(ctx.pushes).toHaveLength(0);
    });

    it('answers 409 and sends nothing when the user has no device', async () => {
      withWebPush();
      const user = await login(ctx);
      const res = await as(user).post('/push/test').expect(409);
      expect(res.body.message).toBe('Turn on notifications on this device first');
      expect(ctx.pushes).toHaveLength(0);
    });

    it('does not count a device the server cannot reach (an FCM token while only web push is set up)', async () => {
      withWebPush();
      const user = await login(ctx);
      await register(user, { kind: 'FCM', endpoint: 'fcm-token-abcdefghijklmnop:APA91bF' }).expect(204);
      await as(user).post('/push/test').expect(409);
      expect(ctx.pushes).toHaveLength(0);
    });

    it('pushes only the caller and answers 200 with the number of their devices', async () => {
      withWebPush();
      const user = await login(ctx);
      const other = await login(ctx);
      await register(user, web('test-mine')).expect(204);
      await register(other, web('test-theirs')).expect(204);

      const res = await as(user).post('/push/test').expect(200);

      expect(res.body).toEqual({ devices: 1 });
      expect(ctx.pushes).toEqual([{ userIds: [user.user.id], push: TEST_PUSH }]);
    });

    it('allows 5 tests per 10 minutes and answers 429 on the sixth', async () => {
      withWebPush();
      const user = await login(ctx);
      await register(user, web('test-throttle')).expect(204);
      // The throttler is switched off under NODE_ENV=test (see auth.e2e-spec.ts).
      process.env.NODE_ENV = 'development';
      try {
        for (let n = 0; n < 5; n++) await as(user).post('/push/test').expect(200);
        const tooMany = await as(user).post('/push/test').expect(429);
        expect(tooMany.body.message).toBe('Too many requests. Please wait a few minutes and try again.');
      } finally {
        process.env.NODE_ENV = 'test';
      }
    });
  });

  describe('cleanup', () => {
    it('logout with pushEndpoint removes that device, and without it still answers 204', async () => {
      const user = await login(ctx);
      await register(user, web('out-1')).expect(204);
      await register(user, web('out-2')).expect(204);

      await ctx.http().post('/auth/logout').send({ refreshToken: user.refreshToken, pushEndpoint: web('out-1').endpoint }).expect(204);
      expect((await rows(user.user.id)).map((row) => row.endpoint)).toEqual([web('out-2').endpoint]);

      const second = await login(ctx, user.phone);
      await ctx.http().post('/auth/logout').send({ refreshToken: second.refreshToken }).expect(204);
      expect(await rows(user.user.id)).toHaveLength(1);
    });

    it('logout never removes a device that belongs to someone else', async () => {
      const owner = await login(ctx);
      const stranger = await login(ctx);
      await register(owner, web('safe')).expect(204);

      await ctx.http().post('/auth/logout').send({ refreshToken: stranger.refreshToken, pushEndpoint: web('safe').endpoint }).expect(204);
      expect(await rows(owner.user.id)).toHaveLength(1);
    });

    it('logout with an unknown token and an endpoint answers 204 and removes nothing', async () => {
      const owner = await login(ctx);
      await register(owner, web('stay')).expect(204);
      await ctx.http().post('/auth/logout').send({ refreshToken: 'unknown', pushEndpoint: web('stay').endpoint }).expect(204);
      expect(await rows(owner.user.id)).toHaveLength(1);
    });

    it('deleting the account removes every device of the user', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await register(user, web('del-1')).expect(204);
      await register(user, web('del-2')).expect(204);

      await as(user).delete('/me').expect(204);

      expect(await rows(user.user.id)).toHaveLength(0);
    });
  });

  describe('events', () => {
    const postTrip = async (who: Session) =>
      (await as(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;
    const like = (who: Session, tripId: string, targetTripId: string) => as(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action: 'LIKE' });

    it('a match pushes only the person who did not swipe last, with the other person\'s first name and nothing private', async () => {
      const first = await loginVerified(ctx, { gender: 'FEMALE', name: 'Asha Rao' });
      const second = await loginVerified(ctx, { gender: 'MALE', name: 'Vikram Shah' });
      const firstTrip = await postTrip(first);
      const secondTrip = await postTrip(second);
      // Posting the second trip pushed the first person about a new traveller; this test is about the match push.
      await ctx.settle();
      ctx.pushes.length = 0;
      await like(first, firstTrip, secondTrip).expect(201);
      expect(ctx.pushes).toHaveLength(0);

      const requestId = (await like(second, secondTrip, firstTrip).expect(201)).body.requestId as string;

      expect(ctx.pushes).toEqual([
        {
          userIds: [first.user.id],
          push: { title: 'New match on Saathi', body: 'You matched with Vikram. Say hello!', url: `chat/${requestId}`, tag: `match-${requestId}` },
        },
      ]);
      expect(JSON.stringify(ctx.pushes)).not.toMatch(/\+91|Jaipur|Manali|Shah/);
    });

    describe('messages', () => {
      let sender: Session;
      let receiver: Session;
      let requestId: string;
      const send = (who: Session, body: string) => as(who).post(`/requests/${requestId}/messages`).send({ body }).expect(201);

      beforeEach(async () => {
        sender = await loginVerified(ctx, { gender: 'FEMALE', name: 'Asha Rao' });
        receiver = await loginVerified(ctx, { gender: 'MALE', name: 'Vikram Shah' });
        const senderTrip = await postTrip(sender);
        const receiverTrip = await postTrip(receiver);
        await like(sender, senderTrip, receiverTrip).expect(201);
        requestId = (await like(receiver, receiverTrip, senderTrip).expect(201)).body.requestId;
        ctx.pushes.length = 0;
      });

      it('the first message pushes the recipient with the sender\'s first name and no message text', async () => {
        await send(sender, 'meet at the station, my number is 9876543210');

        expect(ctx.pushes).toEqual([
          { userIds: [receiver.user.id], push: { title: 'New message', body: 'Asha sent you a message', url: `chat/${requestId}`, tag: `chat-${requestId}` } },
        ]);
        expect(JSON.stringify(ctx.pushes)).not.toMatch(/station|9876543210/);
      });

      it('no second push while unread, none after reading within 5 minutes, and one again after 5 minutes', async () => {
        await send(sender, 'one');
        await send(sender, 'two');
        expect(ctx.pushes).toHaveLength(1);

        // The recipient opens the chat: the notification is read, but it is still recent.
        await as(receiver).get(`/requests/${requestId}/messages`).expect(200);
        await send(sender, 'three');
        expect(ctx.pushes).toHaveLength(1);

        // Read again, and the last notification is now older than 5 minutes.
        await as(receiver).get(`/requests/${requestId}/messages`).expect(200);
        await ctx.prisma.notification.updateMany({ where: { requestId, userId: receiver.user.id }, data: { createdAt: new Date(Date.now() - 6 * 60_000) } });
        await send(sender, 'four');
        expect(ctx.pushes).toHaveLength(2);
      });

      it('each chat has its own quiet window', async () => {
        await send(sender, 'one');
        const third = await loginVerified(ctx, { gender: 'MALE', name: 'Third Person' });
        const senderTrip2 = await postTrip(sender);
        const thirdTrip = await postTrip(third);
        await like(sender, senderTrip2, thirdTrip).expect(201);
        const other = (await like(third, thirdTrip, senderTrip2).expect(201)).body.requestId as string;
        ctx.pushes.length = 0;

        await as(sender).post(`/requests/${other}/messages`).send({ body: 'hi' }).expect(201);
        expect(ctx.pushes).toHaveLength(1);
      });
    });

    describe('ID decisions', () => {
      let admin: Awaited<ReturnType<typeof loginAsAdmin>>;
      const decide = async (action: 'approve' | 'reject') => {
        admin ??= await loginAsAdmin(ctx);
        const user = await loginWithCompleteProfile(ctx, { name: 'Pending Person' });
        await submitIdForReview(ctx, user);
        const entry = (await as(admin).get('/admin/verifications').expect(200)).body.find((i: { userId: string }) => i.userId === user.user.id);
        await as(admin).post(`/admin/verifications/${user.user.id}/id-image-url`).expect(200);
        const body = action === 'approve' ? { seenUpdatedAt: entry.updatedAt } : { seenUpdatedAt: entry.updatedAt, reason: 'The ID photo is blurry, please retake' };
        ctx.pushes.length = 0;
        await as(admin).post(`/admin/verifications/${user.user.id}/${action}`).send(body).expect(204);
        return user;
      };

      it('approving pushes the user, and only them', async () => {
        const user = await decide('approve');
        expect(ctx.pushes).toEqual([
          { userIds: [user.user.id], push: { title: 'Your ID is verified', body: "You can now like travellers' trips.", url: 'search', tag: 'verification' } },
        ]);
      });

      it('rejecting pushes the user a fixed text without the reason', async () => {
        const user = await decide('reject');
        expect(ctx.pushes).toEqual([
          { userIds: [user.user.id], push: { title: 'Your ID needs another look', body: 'Open Saathi to see why and try again.', url: 'verify', tag: 'verification' } },
        ]);
        expect(JSON.stringify(ctx.pushes)).not.toContain('blurry');
      });
    });
  });
});
