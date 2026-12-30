import { bearer, createTestApp, JPEG_BYTES, login, loginAsAdmin, loginWithCompleteProfile, putObjectDirect, resetDb, TestContext } from './helpers';

describe('reports (e2e)', () => {
  let ctx: TestContext;
  let admin: Awaited<ReturnType<typeof loginAsAdmin>>;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    admin = await loginAsAdmin(ctx);
  });
  afterAll(() => ctx.app.close());

  const report = (token: string, body: object) => ctx.http().post('/reports').set(bearer(token)).send(body);
  const adminGet = (path: string) => ctx.http().get(path).set(bearer(admin.accessToken));
  const resolve = (id: string, body: object) =>
    ctx.http().post(`/admin/reports/${id}/resolve`).set(bearer(admin.accessToken)).send(body);

  describe('POST /reports', () => {
    it('answers 201 for any logged-in user and stores an OPEN report', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);

      const res = await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'FAKE_PROFILE', details: 'Photo is a celebrity' }).expect(201);

      const row = await ctx.prisma.report.findUniqueOrThrow({ where: { id: res.body.id } });
      expect(row).toMatchObject({ reporterId: reporter.user.id, reportedUserId: reported.user.id, reason: 'FAKE_PROFILE', status: 'OPEN' });
    });

    it('needs login, and rejects bad input', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);
      await ctx.http().post('/reports').send({ reportedUserId: reported.user.id, reason: 'SPAM' }).expect(401);
      await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'RUDE' }).expect(400);
      await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SPAM', details: 'd'.repeat(1001) }).expect(400);
      await report(reporter.accessToken, { reportedUserId: 'abc', reason: 'SPAM' }).expect(400);
      await report(reporter.accessToken, { reason: 'SPAM' }).expect(400);
    });

    it('refuses to report yourself (400) or an unknown user (404)', async () => {
      const reporter = await login(ctx);
      await report(reporter.accessToken, { reportedUserId: reporter.user.id, reason: 'SPAM' }).expect(400);
      await report(reporter.accessToken, { reportedUserId: '5b8f7d8e-9d52-4c0b-9a37-2f1d3f0a1b11', reason: 'SPAM' }).expect(404);
    });

    it('holds the daily cap under parallel requests: exactly 5 are stored', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);

      const responses = await Promise.all(
        Array.from({ length: 10 }, () => report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SPAM' })),
      );

      expect(responses.filter((r) => r.status === 201)).toHaveLength(5);
      expect(responses.filter((r) => r.status === 429)).toHaveLength(5);
      expect(await ctx.prisma.report.count({ where: { reporterId: reporter.user.id } })).toBe(5);
    });

    it('allows 5 reports per reporter per day and answers 429 for the 6th', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);
      for (let i = 0; i < 5; i++) await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SPAM' }).expect(201);
      await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SPAM' }).expect(429);
    });
  });

  describe('admin report queue', () => {
    it('lists OPEN reports oldest first in the agreed shape', async () => {
      await resetDb(ctx.prisma);
      admin = await loginAsAdmin(ctx);
      const reporter = await login(ctx);
      const reported = await loginWithCompleteProfile(ctx, { name: 'Reported Person' });
      await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'HARASSMENT', details: 'Sent abusive messages' }).expect(201);

      const res = await adminGet('/admin/reports').expect(200);

      expect(res.body).toEqual([
        {
          id: expect.any(String),
          reason: 'HARASSMENT',
          details: 'Sent abusive messages',
          createdAt: expect.any(String),
          albumPhotoUrl: null,
          reporter: { id: reporter.user.id, name: null },
          reported: {
            id: reported.user.id,
            name: 'Reported Person',
            photoUrl: expect.stringContaining(reported.photoKey),
            verificationStatus: 'NONE',
            bannedAt: null,
          },
        },
      ]);
      expect(JSON.stringify(res.body)).not.toMatch(/\+91/);
    });

    it('shows the reported album photo with a link, and null once the file is gone', async () => {
      await resetDb(ctx.prisma);
      admin = await loginAsAdmin(ctx);
      const reporter = await login(ctx);
      const reported = await login(ctx);
      const city = await ctx.prisma.city.create({ data: { name: 'Jaipur', state: 'X' } });
      const trip = await ctx.prisma.trip.create({
        data: { ownerId: reported.user.id, sourceCityId: city.id, destCityId: city.id, dateFrom: new Date(), dateTo: new Date(), mode: 'BUS', lookingFor: 'ANY', isGroup: true },
      });
      const key = `albums/${reported.user.id}/${'a'.repeat(8)}-aaaa-aaaa-aaaa-${'a'.repeat(12)}.jpg`;
      const { ETag } = await putObjectDirect(key, JPEG_BYTES, 'image/jpeg');
      const photo = await ctx.prisma.albumPhoto.create({ data: { tripId: trip.id, uploaderId: reported.user.id, key, etag: ETag! } });
      await ctx.prisma.report.create({ data: { reporterId: reporter.user.id, reportedUserId: reported.user.id, reason: 'SPAM', albumPhotoId: photo.id } });

      const shown = await adminGet('/admin/reports').expect(200);
      expect(shown.body[0].albumPhotoUrl).toEqual(expect.stringContaining(key));

      await ctx.prisma.albumPhoto.update({ where: { id: photo.id }, data: { etag: '"other"' } });
      expect((await adminGet('/admin/reports').expect(200)).body[0].albumPhotoUrl).toBeNull();
    });

    it('filters by status and rejects an unknown status', async () => {
      expect((await adminGet('/admin/reports?status=DISMISSED').expect(200)).body).toEqual([]);
      await adminGet('/admin/reports?status=BOGUS').expect(400);
    });

    it('DISMISS closes the report (204) without banning, and it cannot be resolved twice', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);
      const created = await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SPAM' }).expect(201);

      await resolve(created.body.id, { action: 'DISMISS', note: 'Not enough evidence' }).expect(204);

      await ctx.http().get('/me').set(bearer(reported.accessToken)).expect(200);
      expect(await ctx.prisma.report.findUniqueOrThrow({ where: { id: created.body.id } })).toMatchObject({
        status: 'DISMISSED',
        resolutionNote: 'Not enough evidence',
      });
      await resolve(created.body.id, { action: 'BAN' }).expect(409);
    });

    it('BAN bans the reported user, who is then refused everywhere, and the report shows as ACTIONED', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);
      const created = await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SAFETY' }).expect(201);

      await resolve(created.body.id, { action: 'BAN', note: 'Confirmed' }).expect(204);

      await ctx.http().get('/me').set(bearer(reported.accessToken)).expect(403);
      await ctx.http().post('/auth/refresh').send({ refreshToken: reported.refreshToken }).expect(403);
      expect(await ctx.prisma.bannedPhone.findUnique({ where: { phone: reported.phone } })).not.toBeNull();
      const actioned = await adminGet('/admin/reports?status=ACTIONED').expect(200);
      expect(actioned.body[0].reported).toMatchObject({ id: reported.user.id, bannedAt: expect.any(String) });
      const actions = (await ctx.prisma.auditLog.findMany({ where: { targetUserId: reported.user.id } })).map((a) => a.action).sort();
      expect(actions).toEqual(['REPORT_RESOLVED', 'USER_BANNED']);
    });

    it('lets only one of two parallel resolutions of the same report through, with a single audit entry', async () => {
      const reporter = await login(ctx);
      const reported = await login(ctx);
      const created = await report(reporter.accessToken, { reportedUserId: reported.user.id, reason: 'SAFETY' }).expect(201);

      const results = await Promise.all([resolve(created.body.id, { action: 'BAN' }), resolve(created.body.id, { action: 'BAN' })]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      expect(await ctx.prisma.auditLog.count({ where: { targetUserId: reported.user.id, action: 'REPORT_RESOLVED' } })).toBe(1);
      expect(await ctx.prisma.auditLog.count({ where: { targetUserId: reported.user.id, action: 'USER_BANNED' } })).toBe(1);
    });

    it('answers 400 for a bad action, 404 for an unknown report, and 403 for a normal user', async () => {
      await resolve('x', { action: 'DELETE' }).expect(400);
      await resolve('does-not-exist', { action: 'DISMISS' }).expect(404);
      const user = await login(ctx);
      await ctx.http().post('/admin/reports/x/resolve').set(bearer(user.accessToken)).send({ action: 'DISMISS' }).expect(403);
      await ctx.http().get('/admin/reports').set(bearer(user.accessToken)).expect(403);
    });
  });
});
