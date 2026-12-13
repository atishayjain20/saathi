import { bearer, createTestApp, login, newPhone, resetDb, TestContext } from './helpers';

describe('auth (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
  });
  afterAll(() => ctx.app.close());

  it('GET /health is public', async () => {
    await ctx.http().get('/health').expect(200, { status: 'ok' });
  });

  it('protects every other route by default', async () => {
    await ctx.http().get('/me').expect(401);
    await ctx.http().get('/me').set(bearer('not.a.jwt')).expect(401);
  });

  describe('POST /auth/otp/request', () => {
    it.each(['9876543210', '+915876543210', '+91987654321', '+9198765432101', '+449876543210', ''])(
      'rejects the malformed phone %p',
      async (phone) => {
        await ctx.http().post('/auth/otp/request').send({ phone }).expect(400);
      },
    );

    it('answers 503 when the SMS provider fails, and the failed send does not count against the phone limits', async () => {
      const phone = newPhone();
      const send = jest.spyOn(ctx.sms, 'sendOtp');
      send.mockRejectedValueOnce(new Error('provider down')).mockRejectedValueOnce(new Error('provider down')).mockRejectedValueOnce(new Error('provider down'));

      for (let i = 0; i < 3; i++) await ctx.http().post('/auth/otp/request').send({ phone }).expect(503);
      expect(await ctx.prisma.otpCode.count({ where: { phone } })).toBe(0);

      // Three failures would have used up the 3 codes per 10 minutes if they had been counted.
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      await ctx.http().post('/auth/otp/verify').send({ phone, code: ctx.sms.codes.get(phone), acceptTerms: true }).expect(200);
      send.mockRestore();
    });

    it('rejects extra fields', async () => {
      await ctx.http().post('/auth/otp/request').send({ phone: newPhone(), role: 'ADMIN' }).expect(400);
    });

    it('stores the code hashed and sends it through the SMS sender', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);

      const code = ctx.sms.codes.get(phone)!;
      expect(code).toMatch(/^\d{6}$/);
      const row = await ctx.prisma.otpCode.findFirstOrThrow({ where: { phone } });
      expect(row.codeHash).not.toContain(code);
      expect(row.codeHash).toHaveLength(64);
    });

    it('allows 3 requests per phone in 10 minutes, then answers 429', async () => {
      const phone = newPhone();
      for (let i = 0; i < 3; i++) await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(429);
    });

    it('holds the limit under parallel requests: at most 3 codes are sent', async () => {
      const phone = newPhone();
      const responses = await Promise.all(
        Array.from({ length: 10 }, () => ctx.http().post('/auth/otp/request').send({ phone })),
      );

      const statuses = responses.map((r) => r.status);
      expect(statuses.filter((s) => s === 204)).toHaveLength(3);
      expect(statuses.filter((s) => s === 429)).toHaveLength(7);
      expect(await ctx.prisma.otpCode.count({ where: { phone } })).toBe(3);
    });

    it('caps a phone at 10 codes per day', async () => {
      const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);
      const seedOldCodes = (phone: string, count: number) =>
        ctx.prisma.otpCode.createMany({
          data: Array.from({ length: count }, (_, i) => ({
            phone,
            codeHash: 'x',
            expiresAt: hoursAgo(1),
            createdAt: hoursAgo(1 + i), // all older than the 10-minute window
          })),
        });
      const nine = newPhone();
      const ten = newPhone();
      await seedOldCodes(nine, 9);
      await seedOldCodes(ten, 10);

      await ctx.http().post('/auth/otp/request').send({ phone: nine }).expect(204);
      await ctx.http().post('/auth/otp/request').send({ phone: ten }).expect(429);
    });

    it('answers 403 for a banned phone', async () => {
      const phone = newPhone();
      await ctx.prisma.bannedPhone.create({ data: { phone } });
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(403);
      expect(ctx.sms.codes.has(phone)).toBe(false);
    });
  });

  describe('POST /auth/otp/verify', () => {
    it('creates the user on first login and returns tokens, user and isNewUser', async () => {
      const session = await login(ctx);

      expect(session.isNewUser).toBe(true);
      expect(session.accessToken.split('.')).toHaveLength(3);
      expect(session.refreshToken).toEqual(expect.any(String));
      expect(session.user).toMatchObject({
        phone: session.phone,
        name: null,
        homeCity: null,
        languages: [],
        photoUrl: null,
        verificationStatus: 'NONE',
        profileComplete: false,
        role: 'USER',
      });
      const payload = JSON.parse(Buffer.from(session.accessToken.split('.')[1], 'base64url').toString());
      expect(payload).toMatchObject({ sub: session.user.id, role: 'USER' });
      expect(payload.exp - payload.iat).toBe(900);
    });

    it('answers 400 TERMS_REQUIRED for a new user without acceptTerms, keeps the code usable, and stores termsAcceptedAt on the retry', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const code = ctx.sms.codes.get(phone)!;
      const verify = (extra: object, sent = code) => ctx.http().post('/auth/otp/verify').send({ phone, code: sent, ...extra });

      const missing = await verify({}).expect(400);
      expect(missing.body).toEqual({ statusCode: 400, message: 'Accept the terms to continue', error: 'Bad Request', code: 'TERMS_REQUIRED' });
      expect((await verify({ acceptTerms: false }).expect(400)).body.code).toBe('TERMS_REQUIRED');
      await verify({ acceptTerms: 'yes' }).expect(400);
      expect(await ctx.prisma.user.findUnique({ where: { phone } })).toBeNull();

      // The same code works for the retry: nothing was used up.
      const ok = await verify({ acceptTerms: true }).expect(200);
      expect(ok.body.isNewUser).toBe(true);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { phone } })).termsAcceptedAt).toEqual(expect.any(Date));
    });

    it('refuses a 4th account on one number within 90 days with a generic 403, without using up the code, and allows it again after the window', async () => {
      const phone = newPhone();
      const earlierIds: string[] = [];
      for (let i = 0; i < 3; i++) {
        const session = await login(ctx, phone);
        earlierIds.push(session.user.id);
        await ctx.http().delete('/me').set(bearer(session.accessToken)).expect(204);
      }
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const code = ctx.sms.codes.get(phone)!;
      const verify = (extra: object) => ctx.http().post('/auth/otp/verify').send({ phone, code, ...extra });

      // Refused before the terms step too, so nothing about the answer depends on what the client sent.
      for (const extra of [{}, { acceptTerms: true }]) {
        const refused = await verify(extra).expect(403);
        expect(refused.body).toEqual({
          statusCode: 403,
          message: 'We could not create an account for this number. Please contact support.',
          error: 'Forbidden',
          code: 'ACCOUNT_LIMIT',
        });
      }
      expect(await ctx.prisma.user.findUnique({ where: { phone } })).toBeNull();
      expect((await ctx.prisma.otpCode.findFirstOrThrow({ where: { phone } })).consumedAt).toBeNull();

      await ctx.prisma.user.updateMany({ where: { id: { in: earlierIds } }, data: { createdAt: new Date(Date.now() - 91 * 86_400_000) } });
      await verify({ acceptTerms: true }).expect(200);
    });

    it('does not reveal whether a phone is registered: a wrong code is 401 whether or not the terms were sent', async () => {
      const known = await login(ctx);
      const fresh = newPhone();
      for (const phone of [known.phone, fresh]) {
        await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
        const wrong = ctx.sms.codes.get(phone) === '000000' ? '111111' : '000000';
        await ctx.http().post('/auth/otp/verify').send({ phone, code: wrong }).expect(401);
      }
    });

    it('does not ask an existing user for the terms again, and keeps their stored date', async () => {
      const first = await login(ctx);
      const before = (await ctx.prisma.user.findUniqueOrThrow({ where: { phone: first.phone } })).termsAcceptedAt;
      expect(before).toEqual(expect.any(Date));

      await ctx.http().post('/auth/otp/request').send({ phone: first.phone }).expect(204);
      await ctx.http().post('/auth/otp/verify').send({ phone: first.phone, code: ctx.sms.codes.get(first.phone) }).expect(200);

      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { phone: first.phone } })).termsAcceptedAt).toEqual(before);
    });

    it('logs the same user in again with isNewUser false', async () => {
      const first = await login(ctx);
      const second = await login(ctx, first.phone);
      expect(second.isNewUser).toBe(false);
      expect(second.user.id).toBe(first.user.id);
    });

    it('answers 401 for a wrong code and does not accept the code afterwards if it was already used', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const code = ctx.sms.codes.get(phone)!;
      const wrong = code === '000000' ? '111111' : '000000';

      await ctx.http().post('/auth/otp/verify').send({ phone, code: wrong }).expect(401);
      await ctx.http().post('/auth/otp/verify').send({ phone, code, acceptTerms: true }).expect(200);
      await ctx.http().post('/auth/otp/verify').send({ phone, code }).expect(401);
    });

    it('answers 401 for an expired code', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      await ctx.prisma.otpCode.updateMany({ where: { phone }, data: { expiresAt: new Date(Date.now() - 1000) } });

      await ctx.http().post('/auth/otp/verify').send({ phone, code: ctx.sms.codes.get(phone) }).expect(401);
    });

    it('locks the code after 5 wrong attempts, even for the right code', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const code = ctx.sms.codes.get(phone)!;
      const wrong = code === '000000' ? '111111' : '000000';

      for (let i = 0; i < 5; i++) await ctx.http().post('/auth/otp/verify').send({ phone, code: wrong }).expect(401);
      await ctx.http().post('/auth/otp/verify').send({ phone, code }).expect(401);
    });

    it('answers 401 when no code was requested, and 400 for a malformed code', async () => {
      await ctx.http().post('/auth/otp/verify').send({ phone: newPhone(), code: '123456' }).expect(401);
      await ctx.http().post('/auth/otp/verify').send({ phone: newPhone(), code: '12345' }).expect(400);
    });

    it('only the newest code works after a second request', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const first = ctx.sms.codes.get(phone)!;
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      const second = ctx.sms.codes.get(phone)!;

      if (first !== second) await ctx.http().post('/auth/otp/verify').send({ phone, code: first }).expect(401);
      await ctx.http().post('/auth/otp/verify').send({ phone, code: second, acceptTerms: true }).expect(200);
    });

    it('refuses a phone that was banned after the code was sent', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      await ctx.prisma.bannedPhone.create({ data: { phone } });
      await ctx.http().post('/auth/otp/verify').send({ phone, code: ctx.sms.codes.get(phone) }).expect(403);
    });
  });

  describe('POST /auth/refresh', () => {
    it('rotates the refresh token and the new access token works', async () => {
      const session = await login(ctx);

      const res = await ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(200);

      expect(Object.keys(res.body).sort()).toEqual(['accessToken', 'refreshToken']);
      expect(res.body.refreshToken).not.toBe(session.refreshToken);
      await ctx.http().get('/me').set(bearer(res.body.accessToken)).expect(200);
    });

    it('stores refresh tokens only as hashes, expiring in 30 days', async () => {
      const session = await login(ctx);
      const rows = await ctx.prisma.refreshToken.findMany({ where: { userId: session.user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0].tokenHash).not.toBe(session.refreshToken);
      const days = (rows[0].expiresAt.getTime() - Date.now()) / 86_400_000;
      expect(days).toBeGreaterThan(29.9);
      expect(days).toBeLessThanOrEqual(30);
    });

    it('revokes every token of the user when a rotated token is reused', async () => {
      const session = await login(ctx);
      const rotated = await ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(200);

      await ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401); // reuse
      await ctx.http().post('/auth/refresh').send({ refreshToken: rotated.body.refreshToken }).expect(401); // victim too
    });

    it('answers 401 for an unknown token and for an expired one', async () => {
      await ctx.http().post('/auth/refresh').send({ refreshToken: 'unknown' }).expect(401);

      const session = await login(ctx);
      await ctx.prisma.refreshToken.updateMany({
        where: { userId: session.user.id },
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('does not let a parallel double-use create two live sessions', async () => {
      const session = await login(ctx);
      const [a, b] = await Promise.all([
        ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }),
        ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }),
      ]);
      expect([a.status, b.status].sort()).toEqual([200, 401]);
      const live = await ctx.prisma.refreshToken.count({ where: { userId: session.user.id, revokedAt: null } });
      expect(live).toBe(0);
    });
  });

  describe('POST /auth/logout', () => {
    it('answers 204 and the refresh token stops working', async () => {
      const session = await login(ctx);
      await ctx.http().post('/auth/logout').send({ refreshToken: session.refreshToken }).expect(204);
      await ctx.http().post('/auth/refresh').send({ refreshToken: session.refreshToken }).expect(401);
    });

    it('answers 204 for an unknown token too', async () => {
      await ctx.http().post('/auth/logout').send({ refreshToken: 'unknown' }).expect(204);
    });
  });

  describe('per-IP throttling', () => {
    const originalEnv = process.env.NODE_ENV;
    // The throttler is switched off under NODE_ENV=test so other suites can log in freely.
    beforeAll(() => (process.env.NODE_ENV = 'development'));
    afterAll(() => (process.env.NODE_ENV = originalEnv));

    it('answers 429 once one IP sends too many code requests, whatever the phone', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 25; i++) {
        statuses.push((await ctx.http().post('/auth/otp/request').send({ phone: newPhone() })).status);
      }
      expect(statuses.slice(0, 20).every((s) => s === 204)).toBe(true);
      expect(statuses.slice(20)).toEqual([429, 429, 429, 429, 429]);
    });
  });
});
