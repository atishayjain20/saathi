import {
  ADMIN2_PHONE,
  ADMIN_PHONE,
  bearer,
  completeProfile,
  createTestApp,
  login,
  loginAsAdmin,
  loginWithCompleteProfile,
  newPhone,
  objectExists,
  putObjectDirect,
  JPEG_BYTES,
  resetDb,
  submitIdForReview,
  TestContext,
} from './helpers';

import { SELFIE_POSES } from '../src/users/selfie-poses';

const SUSPENDED = {
  statusCode: 403,
  message: 'Your account has been suspended',
  error: 'Forbidden',
  code: 'ACCOUNT_SUSPENDED',
};

describe('admin (e2e)', () => {
  let ctx: TestContext;
  let admin: Awaited<ReturnType<typeof loginAsAdmin>>;
  let admin2: Awaited<ReturnType<typeof loginAsAdmin>>;

  const as = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const asAdmin = {
    get: (path: string) => as(admin).get(path),
    post: (path: string) => as(admin).post(path),
  };

  const startAdmins = async () => {
    admin = await loginAsAdmin(ctx);
    admin2 = await loginAsAdmin(ctx, ADMIN2_PHONE);
    await ctx.prisma.user.update({ where: { id: admin.user.id }, data: { name: 'Founder Admin' } });
  };

  // What the admin UI does: load the queue, remember updatedAt, view the ID.
  const queueEntry = async (who: { accessToken: string }, userId: string) =>
    (await as(who).get('/admin/verifications').expect(200)).body.find((i: { userId: string }) => i.userId === userId);
  const viewId = (who: { accessToken: string }, userId: string) => as(who).post(`/admin/verifications/${userId}/id-image-url`);
  const approve = (who: { accessToken: string }, userId: string, seenUpdatedAt: string) =>
    as(who).post(`/admin/verifications/${userId}/approve`).send({ seenUpdatedAt });
  const reject = (who: { accessToken: string }, userId: string, seenUpdatedAt: string, reason = 'ID photo is blurry') =>
    as(who).post(`/admin/verifications/${userId}/reject`).send({ reason, seenUpdatedAt });

  // A user with a submitted ID whom admin has looked at: returns what the approve call needs.
  const pendingAndViewed = async (name?: string) => {
    const user = await loginWithCompleteProfile(ctx, { name });
    await submitIdForReview(ctx, user);
    const entry = await queueEntry(admin, user.user.id);
    await viewId(admin, user.user.id).expect(200);
    return { user, seen: entry.updatedAt as string };
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    await startAdmins();
  });
  afterAll(() => ctx.app.close());

  describe('who is an admin', () => {
    it('gives the role ADMIN to phones listed in ADMIN_PHONES, in the response and in the token', async () => {
      expect(admin.phone).toBe(ADMIN_PHONE);
      expect(admin.user.role).toBe('ADMIN');
      expect(admin2.user.role).toBe('ADMIN');
      const payload = JSON.parse(Buffer.from(admin.accessToken.split('.')[1], 'base64url').toString());
      expect(payload.role).toBe('ADMIN');
    });

    it('answers 403 (without an account-suspended code) on every admin route for a normal user, and 401 without a token', async () => {
      const user = await login(ctx);
      const routes: [string, string][] = [
        ['get', '/admin/verifications'],
        ['post', '/admin/verifications/x/id-image-url'],
        ['post', '/admin/verifications/x/approve'],
        ['post', '/admin/verifications/x/reject'],
        ['get', '/admin/reports'],
        ['post', '/admin/reports/x/resolve'],
        ['get', '/admin/users?banned=true'],
        ['post', '/admin/users/x/ban'],
        ['post', '/admin/users/x/unban'],
        ['get', '/admin/audit-log'],
      ];
      for (const [method, path] of routes) {
        const call = (ctx.http() as unknown as Record<string, (p: string) => import('supertest').Test>)[method];
        const forbidden = await call.call(ctx.http(), path).set(bearer(user.accessToken)).send({}).expect(403);
        expect(forbidden.body).not.toHaveProperty('code');
        await call.call(ctx.http(), path).send({}).expect(401);
      }
    });

    it('takes the role away when the phone is not in ADMIN_PHONES (a stale ADMIN in the database does not count)', async () => {
      const user = await login(ctx);
      await ctx.prisma.user.update({ where: { id: user.user.id }, data: { role: 'ADMIN' } });

      await ctx.http().get('/admin/audit-log').set(bearer(user.accessToken)).expect(403);

      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      expect(row.role).toBe('USER');
    });
  });

  describe('verification queue', () => {
    it('lists PENDING users oldest first in the agreed shape, with updatedAt, without ID image or phone', async () => {
      await resetDb(ctx.prisma);
      await startAdmins();
      const first = await loginWithCompleteProfile(ctx, { name: 'First User' });
      const second = await loginWithCompleteProfile(ctx, { name: 'Second User' });
      const notSubmitted = await loginWithCompleteProfile(ctx, { name: 'Never Submitted' });
      await submitIdForReview(ctx, second, '2222');
      await new Promise((r) => setTimeout(r, 20));
      await submitIdForReview(ctx, first, '1111');

      const res = await asAdmin.get('/admin/verifications').expect(200);

      expect(res.body.map((i: { name: string }) => i.name)).toEqual(['Second User', 'First User']);
      expect(res.body[0]).toEqual({
        userId: second.user.id,
        name: 'Second User',
        dob: '1995-04-10',
        age: expect.any(Number),
        gender: 'FEMALE',
        homeCity: { id: expect.any(Number), name: 'Jaipur', state: 'Rajasthan' },
        photoUrl: expect.stringContaining(second.photoKey),
        idType: 'AADHAAR_MASKED',
        idNumberMasked: 'XXXX-XXXX-2222',
        submittedAt: expect.any(String),
        updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
        selfie: { pose: expect.any(String), poseText: expect.any(String) },
        duplicates: { sameIdAccounts: [], earlierAccountsOnNumber: 0, earlierReports: 0, matchesBannedId: false },
      });
      expect(res.body[0].age).toBeGreaterThanOrEqual(30);
      expect(JSON.stringify(res.body)).not.toMatch(/idImage|selfieKey|selfies\/|\+91/);
      expect(res.body.some((i: { userId: string }) => i.userId === notSubmitted.user.id)).toBe(false);
    });

    it('never shows an admin their own ID, but another admin sees it', async () => {
      await completeProfile(ctx, admin, { name: 'Founder Admin' });
      await submitIdForReview(ctx, admin, '4444');

      expect(await queueEntry(admin, admin.user.id)).toBeUndefined();
      expect(await queueEntry(admin2, admin.user.id)).toMatchObject({ userId: admin.user.id, idNumberMasked: 'XXXX-XXXX-4444' });
    });

    it('filters by status and rejects an unknown one', async () => {
      await asAdmin.get('/admin/verifications?status=APPROVED').expect(200);
      await asAdmin.get('/admin/verifications?status=BOGUS').expect(400);
    });
  });

  describe('viewing an ID image', () => {
    it('returns a 60-second no-store link that works, and writes an audit entry', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);

      const res = await viewId(admin, user.user.id).expect(200);

      expect(new URL(res.body.url).searchParams.get('X-Amz-Expires')).toBe('60');
      const download = await fetch(res.body.url);
      expect(download.status).toBe(200);
      expect(download.headers.get('cache-control')).toBe('no-store');
      const entry = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'ID_IMAGE_VIEWED', targetUserId: user.user.id } });
      expect(entry.adminId).toBe(admin.user.id);
    });

    it('answers 409 and logs nothing when the file was swapped after it was submitted', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const key = await submitIdForReview(ctx, user);
      await putObjectDirect(key, Buffer.concat([JPEG_BYTES, Buffer.from('swapped')]), 'image/jpeg');

      const res = await viewId(admin, user.user.id).expect(409);

      expect(res.body.message).toBe('Image changed, ask user to re-upload');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'ID_IMAGE_VIEWED', targetUserId: user.user.id } })).toBe(0);
    });

    it('answers 404 for a user without an ID image or an unknown user', async () => {
      const user = await login(ctx);
      await viewId(admin, user.user.id).expect(404);
      await viewId(admin, 'does-not-exist').expect(404);
    });
  });

  describe('selfie', () => {
    it('shows the pose the user was asked for in the queue, with its text', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });

      const entry = await queueEntry(admin, user.user.id);

      expect(entry.selfie).toEqual({ pose: row.selfiePose, poseText: SELFIE_POSES[row.selfiePose as keyof typeof SELFIE_POSES] });
    });

    it('returns a 60-second no-store selfie link next to the ID link, and one audit entry with both keys', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const idImageKey = await submitIdForReview(ctx, user);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });

      const res = await viewId(admin, user.user.id).expect(200);

      expect(res.body.url).toContain(idImageKey);
      expect(res.body.selfieUrl).toContain(row.selfieKey);
      expect(new URL(res.body.selfieUrl).searchParams.get('X-Amz-Expires')).toBe('60');
      const download = await fetch(res.body.selfieUrl);
      expect(download.status).toBe(200);
      expect(download.headers.get('cache-control')).toBe('no-store');
      const entries = await ctx.prisma.auditLog.findMany({ where: { action: 'ID_IMAGE_VIEWED', targetUserId: user.user.id } });
      expect(entries).toHaveLength(1);
      expect(entries[0].details).toEqual({ idImageKey, selfieKey: row.selfieKey });
    });

    it('answers 409 and logs nothing when only the selfie file was swapped after it was submitted', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      await putObjectDirect(row.selfieKey!, Buffer.concat([JPEG_BYTES, Buffer.from('swapped')]), 'image/jpeg');

      const res = await viewId(admin, user.user.id).expect(409);

      expect(res.body.message).toBe('Image changed, ask user to re-upload');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'ID_IMAGE_VIEWED', targetUserId: user.user.id } })).toBe(0);
    });

    it('answers 409 on approve when the selfie was swapped after the admin viewed it', async () => {
      const { user, seen } = await pendingAndViewed();
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      await putObjectDirect(row.selfieKey!, Buffer.concat([JPEG_BYTES, Buffer.from('swapped')]), 'image/jpeg');

      const res = await approve(admin, user.user.id, seen).expect(409);

      expect(res.body.message).toBe('Image changed, ask user to re-upload');
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).verificationStatus).toBe('PENDING');
    });

    it('keeps the selfie file and its columns after approve and after reject (kept while the account is active)', async () => {
      const approved = await pendingAndViewed();
      const approvedRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: approved.user.user.id } });
      await approve(admin, approved.user.user.id, approved.seen).expect(204);

      const rejected = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, rejected);
      const rejectedRow = await ctx.prisma.user.findUniqueOrThrow({ where: { id: rejected.user.id } });
      await reject(admin, rejected.user.id, (await queueEntry(admin, rejected.user.id)).updatedAt).expect(204);

      for (const before of [approvedRow, rejectedRow]) {
        const after = await ctx.prisma.user.findUniqueOrThrow({ where: { id: before.id } });
        expect(after).toMatchObject({ selfieKey: before.selfieKey, selfieEtag: before.selfieEtag, selfiePose: before.selfiePose });
        expect(await objectExists(before.selfieKey!)).toBe(true);
      }
    });

    it('still reviews an ID that was pending before selfies were required: no selfie entry, no selfie link, approve works', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      await ctx.prisma.user.update({ where: { id: user.user.id }, data: { selfieKey: null, selfieEtag: null, selfiePose: null } });

      const entry = await queueEntry(admin, user.user.id);
      expect(entry.selfie).toBeNull();
      const view = await viewId(admin, user.user.id).expect(200);
      expect(view.body).toEqual({ url: expect.any(String), selfieUrl: null });
      await approve(admin, user.user.id, entry.updatedAt).expect(204);

      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).verificationStatus).toBe('APPROVED');
      const logged = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'ID_IMAGE_VIEWED', targetUserId: user.user.id } });
      expect(logged.details).toMatchObject({ selfieKey: null });
    });
  });

  describe('approve', () => {
    it('approves what the admin saw (204), the user sees APPROVED, and a second approval is a 409', async () => {
      const { user, seen } = await pendingAndViewed();

      await approve(admin, user.user.id, seen).expect(204);

      const me = await ctx.http().get('/me').set(bearer(user.accessToken)).expect(200);
      expect(me.body).toMatchObject({ verificationStatus: 'APPROVED', rejectionReason: null });
      await approve(admin, user.user.id, seen).expect(409);
      await reject(admin, user.user.id, seen, 'too late').expect(409);
    });

    it('answers 409 "View the ID before approving" when this admin has not viewed it; another admin\'s view does not count', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const entry = await queueEntry(admin, user.user.id);

      const res = await approve(admin, user.user.id, entry.updatedAt).expect(409);
      expect(res.body.message).toBe('View the ID before approving');

      await viewId(admin2, user.user.id).expect(200);
      await approve(admin, user.user.id, entry.updatedAt).expect(409);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).verificationStatus).toBe('PENDING');
    });

    it('answers 409 "View the ID before approving" when the user changed their profile after the admin viewed the ID', async () => {
      const { user } = await pendingAndViewed();
      await ctx.http().patch('/me').set(bearer(user.accessToken)).send({ name: 'Changed Name' }).expect(200);
      // The admin reloads the queue (new updatedAt) but does not open the ID again.
      const reloaded = await queueEntry(admin, user.user.id);

      const res = await approve(admin, user.user.id, reloaded.updatedAt).expect(409);

      expect(res.body.message).toBe('View the ID before approving');
      await viewId(admin, user.user.id).expect(200);
      await approve(admin, user.user.id, reloaded.updatedAt).expect(204);
    });

    it('answers 409 "Profile changed" when the user changed after the admin loaded the queue', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const seen = (await queueEntry(admin, user.user.id)).updatedAt;
      await ctx.http().patch('/me').set(bearer(user.accessToken)).send({ bio: 'edited after the admin loaded the queue' }).expect(200);
      await viewId(admin, user.user.id).expect(200); // viewed after the edit, so only the stale queue data is wrong

      const res = await approve(admin, user.user.id, seen).expect(409);

      expect(res.body.message).toBe('Profile changed, reload and check again');
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).verificationStatus).toBe('PENDING');
      expect(await ctx.prisma.auditLog.count({ where: { action: 'ID_APPROVED', targetUserId: user.user.id } })).toBe(0);
    });

    it('answers 409 when the ID image was swapped after the admin viewed it', async () => {
      const { user, seen } = await pendingAndViewed();
      const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
      await putObjectDirect(row.idImageKey!, Buffer.concat([JPEG_BYTES, Buffer.from('swapped')]), 'image/jpeg');

      const res = await approve(admin, user.user.id, seen).expect(409);

      expect(res.body.message).toBe('Image changed, ask user to re-upload');
    });

    it('lets only one of two admins decide the same profile', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const seen = (await queueEntry(admin, user.user.id)).updatedAt;
      await viewId(admin, user.user.id).expect(200);
      await viewId(admin2, user.user.id).expect(200);

      const results = await Promise.all([approve(admin, user.user.id, seen), approve(admin2, user.user.id, seen)]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'ID_APPROVED', targetUserId: user.user.id } })).toBe(1);
    });

    it('answers 403 when an admin approves or rejects their own ID', async () => {
      const own = (await ctx.prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } })).updatedAt.toISOString();
      await viewId(admin, admin.user.id).expect(200);

      await approve(admin, admin.user.id, own).expect(403);
      await reject(admin, admin.user.id, own).expect(403);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } })).verificationStatus).toBe('PENDING');
    });

    it('answers 409 for a user who never submitted an ID, 404 for an unknown user, and 400 without a valid seenUpdatedAt', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await approve(admin, user.user.id, new Date().toISOString()).expect(409);
      await approve(admin, 'nope', new Date().toISOString()).expect(404);
      await asAdmin.post(`/admin/verifications/${user.user.id}/approve`).send({}).expect(400);
      await asAdmin.post(`/admin/verifications/${user.user.id}/approve`).send({ seenUpdatedAt: 'yesterday' }).expect(400);
    });
  });

  describe('reject', () => {
    it('rejects with a reason the user can read; the user can then submit again and the reason clears', async () => {
      const { user, seen } = await pendingAndViewed();

      await reject(admin, user.user.id, seen).expect(204);

      const me = await ctx.http().get('/me').set(bearer(user.accessToken)).expect(200);
      expect(me.body).toMatchObject({ verificationStatus: 'REJECTED', rejectionReason: 'ID photo is blurry' });
      await reject(admin, user.user.id, seen, 'again').expect(409);

      await submitIdForReview(ctx, user, '9999');
      const again = await ctx.http().get('/me').set(bearer(user.accessToken)).expect(200);
      expect(again.body).toMatchObject({ verificationStatus: 'PENDING', rejectionReason: null });
    });

    it('does not need the ID to have been viewed, but answers 409 "Profile changed" for a stale view of the profile', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      const seen = (await queueEntry(admin, user.user.id)).updatedAt;
      await ctx.http().patch('/me').set(bearer(user.accessToken)).send({ bio: 'changed' }).expect(200);

      const res = await reject(admin, user.user.id, seen).expect(409);

      expect(res.body.message).toBe('Profile changed, reload and check again');
      const fresh = (await queueEntry(admin, user.user.id)).updatedAt;
      await reject(admin, user.user.id, fresh).expect(204);
    });

    it('lets only one of an approve and a reject on the same profile win', async () => {
      const { user, seen } = await pendingAndViewed();

      const results = await Promise.all([approve(admin, user.user.id, seen), reject(admin2, user.user.id, seen)]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      const decided = await ctx.prisma.auditLog.count({
        where: { targetUserId: user.user.id, action: { in: ['ID_APPROVED', 'ID_REJECTED'] } },
      });
      expect(decided).toBe(1);
    });

    it.each([
      [{ seenUpdatedAt: '2026-12-11T09:30:00.123Z' }],
      [{ reason: 'ab', seenUpdatedAt: '2026-12-11T09:30:00.123Z' }],
      [{ reason: 'x'.repeat(301), seenUpdatedAt: '2026-12-11T09:30:00.123Z' }],
      [{ reason: 'ok reason' }],
      [{ reason: 'ok reason', seenUpdatedAt: '2026-12-11T09:30:00.123Z', extra: 1 }],
    ])('rejects an invalid reject body %j with 400', async (body) => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user);
      await asAdmin.post(`/admin/verifications/${user.user.id}/reject`).send(body).expect(400);
    });
  });

  describe('bans', () => {
    it('a banned user is refused everywhere with the ACCOUNT_SUSPENDED code, cannot refresh, and cannot get a new code', async () => {
      const user = await loginWithCompleteProfile(ctx);

      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({ reason: 'Harassment reports' }).expect(204);

      const auth = bearer(user.accessToken);
      expect((await ctx.http().get('/me').set(auth).expect(403)).body).toEqual(SUSPENDED);
      expect((await ctx.http().patch('/me').set(auth).send({ bio: 'hi' }).expect(403)).body).toEqual(SUSPENDED);
      await ctx.http().post('/me/photo-upload-url').set(auth).send({ contentType: 'image/png', contentLength: 5 }).expect(403);
      await ctx.http().get('/trips/mine').set(auth).expect(403);
      await ctx.http().post('/reports').set(auth).send({ reportedUserId: admin.user.id, reason: 'SPAM' }).expect(403);
      expect((await ctx.http().post('/auth/refresh').send({ refreshToken: user.refreshToken }).expect(403)).body).toEqual(SUSPENDED);
      expect((await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(403)).body).toEqual(SUSPENDED);

      expect(await ctx.prisma.refreshToken.count({ where: { userId: user.user.id, revokedAt: null } })).toBe(0);
      expect(await ctx.prisma.bannedPhone.findUnique({ where: { phone: user.phone } })).toMatchObject({ reason: 'Harassment reports' });
      const entry = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'USER_BANNED', targetUserId: user.user.id } });
      expect(entry.details).toEqual({ reason: 'Harassment reports' });
    });

    it('OTP verify also answers ACCOUNT_SUSPENDED for a phone banned after the code was sent', async () => {
      const phone = newPhone();
      await ctx.http().post('/auth/otp/request').send({ phone }).expect(204);
      await ctx.prisma.bannedPhone.create({ data: { phone } });
      const res = await ctx.http().post('/auth/otp/verify').send({ phone, code: ctx.sms.codes.get(phone) }).expect(403);
      expect(res.body).toEqual(SUSPENDED);
    });

    it('lists banned users newest first with the reason, so they can be unbanned; unbanned users disappear', async () => {
      const older = await loginWithCompleteProfile(ctx, { name: 'Older Ban' });
      const newer = await login(ctx);
      await asAdmin.post(`/admin/users/${older.user.id}/ban`).send({ reason: 'Fake profile' }).expect(204);
      await new Promise((r) => setTimeout(r, 20));
      await asAdmin.post(`/admin/users/${newer.user.id}/ban`).send({ reason: 'Spam account' }).expect(204);

      const res = await asAdmin.get('/admin/users?banned=true').expect(200);

      const ids = res.body.map((u: { id: string }) => u.id);
      expect(ids.indexOf(newer.user.id)).toBeLessThan(ids.indexOf(older.user.id));
      expect(res.body.find((u: { id: string }) => u.id === older.user.id)).toEqual({
        id: older.user.id,
        name: 'Older Ban',
        photoUrl: expect.stringContaining(older.photoKey),
        bannedAt: expect.any(String),
        banReason: 'Fake profile',
      });
      expect(JSON.stringify(res.body)).not.toMatch(/\+91/);

      await asAdmin.post(`/admin/users/${older.user.id}/unban`).expect(204);
      const after = await asAdmin.get('/admin/users?banned=true').expect(200);
      expect(after.body.map((u: { id: string }) => u.id)).not.toContain(older.user.id);
      await asAdmin.get('/admin/users?banned=false').expect(400);
      await asAdmin.get('/admin/users').expect(400);
    });

    it('unban lets the phone log in again, but the old refresh token stays dead', async () => {
      const user = await login(ctx);
      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({ reason: 'Spam account' }).expect(204);
      await asAdmin.post(`/admin/users/${user.user.id}/unban`).expect(204);

      expect(await ctx.prisma.bannedPhone.findUnique({ where: { phone: user.phone } })).toBeNull();
      await ctx.http().post('/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);
      const again = await login(ctx, user.phone);
      expect(again.user.id).toBe(user.user.id);
      await ctx.http().get('/me').set(bearer(again.accessToken)).expect(200);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'USER_UNBANNED', targetUserId: user.user.id } })).toBe(1);
    });

    it('answers 409 and writes no audit entry when unbanning a user who is not banned', async () => {
      const user = await login(ctx);
      await asAdmin.post(`/admin/users/${user.user.id}/unban`).expect(409);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'USER_UNBANNED', targetUserId: user.user.id } })).toBe(0);
    });

    it('requires a reason of 3 to 300 characters', async () => {
      const user = await login(ctx);
      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({}).expect(400);
      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({ reason: 'ab' }).expect(400);
    });

    it('answers 404 for an unknown user and 409 when the target is an admin', async () => {
      await asAdmin.post('/admin/users/nope/ban').send({ reason: 'because' }).expect(404);
      await asAdmin.post('/admin/users/nope/unban').expect(404);
      await asAdmin.post(`/admin/users/${admin2.user.id}/ban`).send({ reason: 'because' }).expect(409);
    });

    it('banning twice is harmless', async () => {
      const user = await login(ctx);
      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({ reason: 'first' }).expect(204);
      await asAdmin.post(`/admin/users/${user.user.id}/ban`).send({ reason: 'second' }).expect(204);
    });
  });

  describe('fake-account warnings in the ID queue', () => {
    const submitted = async (last4: string) => {
      const user = await loginWithCompleteProfile(ctx);
      await submitIdForReview(ctx, user, last4);
      return user;
    };

    it('lists accounts with the same ID type, last 4 and date of birth, each on the other card, banned ones too', async () => {
      const first = await submitted('7777');
      const second = await submitted('7777');
      const different = await submitted('8888');

      const firstEntry = await queueEntry(admin, first.user.id);
      expect(firstEntry.duplicates).toEqual({
        sameIdAccounts: [{ userId: second.user.id, name: 'Asha Rao', verificationStatus: 'PENDING', banned: false }],
        earlierAccountsOnNumber: 0,
        earlierReports: 0,
        matchesBannedId: false,
      });
      expect((await queueEntry(admin, second.user.id)).duplicates.sameIdAccounts.map((a: { userId: string }) => a.userId)).toEqual([first.user.id]);
      expect((await queueEntry(admin, different.user.id)).duplicates.sameIdAccounts).toEqual([]);

      await asAdmin.post(`/admin/users/${second.user.id}/ban`).send({ reason: 'Fake account' }).expect(204);
      expect((await queueEntry(admin, first.user.id)).duplicates.sameIdAccounts).toEqual([expect.objectContaining({ userId: second.user.id, banned: true })]);
    });

    it('records the same-ID accounts in the approval log entry', async () => {
      const first = await submitted('6666');
      const second = await submitted('6666');
      const entry = await queueEntry(admin, second.user.id);
      await viewId(admin, second.user.id).expect(200);

      await approve(admin, second.user.id, entry.updatedAt).expect(204);

      const log = await ctx.prisma.auditLog.findFirstOrThrow({ where: { action: 'ID_APPROVED', targetUserId: second.user.id } });
      expect(log.details).toEqual({ sameIdAs: [first.user.id], matchesBannedId: false });
    });

    it('recognises the ID of a banned user who deleted the account when a new number submits it, and unbanning clears the fingerprint', async () => {
      const banned = await submitted('4321');
      await asAdmin.post(`/admin/users/${banned.user.id}/ban`).send({ reason: 'Fake account' }).expect(204);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: banned.user.id } })).bannedIdFingerprint).toEqual(expect.any(String));

      await as(banned).delete('/me').expect(204);
      const gone = await ctx.prisma.user.findUniqueOrThrow({ where: { id: banned.user.id } });
      expect(gone).toMatchObject({ idType: null, idNumberMasked: null, dob: null, bannedIdFingerprint: expect.any(String) });

      const returning = await submitted('4321');
      expect((await queueEntry(admin, returning.user.id)).duplicates.matchesBannedId).toBe(true);
      expect((await queueEntry(admin, (await submitted('1010')).user.id)).duplicates.matchesBannedId).toBe(false);

      await asAdmin.post(`/admin/users/${banned.user.id}/unban`).expect(204);
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: banned.user.id } })).bannedIdFingerprint).toBeNull();
      expect((await queueEntry(admin, returning.user.id)).duplicates.matchesBannedId).toBe(false);
    });

    it('recognises the ID of a user who deleted the account before being banned, then moves the kept fingerprint to the banned one', async () => {
      const gone = await submitted('5151');
      await as(gone).delete('/me').expect(204);
      const kept = await ctx.prisma.user.findUniqueOrThrow({ where: { id: gone.user.id } });
      expect(kept).toMatchObject({ idType: null, bannedIdFingerprint: null, deletedIdFingerprint: expect.any(String) });

      await asAdmin.post(`/admin/users/${gone.user.id}/ban`).send({ reason: 'Fake account' }).expect(204);
      const banned = await ctx.prisma.user.findUniqueOrThrow({ where: { id: gone.user.id } });
      expect(banned).toMatchObject({ bannedIdFingerprint: kept.deletedIdFingerprint, deletedIdFingerprint: null });

      const returning = await submitted('5151');
      expect((await queueEntry(admin, returning.user.id)).duplicates.matchesBannedId).toBe(true);
    });

    it('erases the kept fingerprint of accounts deleted over 90 days ago when another account is deleted, and keeps recent ones', async () => {
      const old = await submitted('5252');
      const recent = await submitted('5353');
      await as(old).delete('/me').expect(204);
      await as(recent).delete('/me').expect(204);
      await ctx.prisma.user.update({ where: { id: old.user.id }, data: { deletedAt: new Date(Date.now() - 91 * 86_400_000) } });

      await as(await submitted('5454')).delete('/me').expect(204);

      const fingerprintOf = async (id: string) => (await ctx.prisma.user.findUniqueOrThrow({ where: { id } })).deletedIdFingerprint;
      expect(await fingerprintOf(old.user.id)).toBeNull();
      expect(await fingerprintOf(recent.user.id)).toEqual(expect.any(String));
    });

    it('counts earlier deleted accounts on the same number, and the reports against them', async () => {
      const phone = newPhone();
      const earlier = await login(ctx, phone);
      const reporter = await loginWithCompleteProfile(ctx);
      await ctx.prisma.report.create({ data: { reporterId: reporter.user.id, reportedUserId: earlier.user.id, reason: 'FAKE_PROFILE' } });
      await as(earlier).delete('/me').expect(204);

      const again = await login(ctx, phone);
      await completeProfile(ctx, again);
      await submitIdForReview(ctx, again, '2468');

      expect((await queueEntry(admin, again.user.id)).duplicates).toMatchObject({ earlierAccountsOnNumber: 1, earlierReports: 1 });
    });
  });

  describe('audit log', () => {
    it('lists admin actions newest first with admin and target names, and honours the limit', async () => {
      const all = await asAdmin.get('/admin/audit-log').expect(200);

      expect(all.body.length).toBeGreaterThan(3);
      expect(Object.keys(all.body[0]).sort()).toEqual(['action', 'admin', 'adminId', 'createdAt', 'details', 'id', 'target', 'targetUserId']);
      const names = all.body.find((e: { action: string; target: { name: string | null } }) => e.action === 'USER_BANNED' && e.target.name === 'Older Ban');
      expect(names).toMatchObject({
        adminId: admin.user.id,
        admin: { id: admin.user.id, name: 'Founder Admin', deleted: false },
        target: { id: expect.any(String), name: 'Older Ban' },
      });
      expect(names.target.id).toBe(names.targetUserId);
      const times = all.body.map((e: { createdAt: string }) => e.createdAt);
      expect(times).toEqual([...times].sort().reverse());
      const actions = all.body.map((e: { action: string }) => e.action);
      for (const expected of ['ID_IMAGE_VIEWED', 'ID_APPROVED', 'ID_REJECTED', 'USER_BANNED', 'USER_UNBANNED']) {
        expect(actions).toContain(expected);
      }

      const limited = await asAdmin.get('/admin/audit-log?limit=2').expect(200);
      expect(limited.body).toHaveLength(2);
      await asAdmin.get('/admin/audit-log?limit=0').expect(400);
      await asAdmin.get('/admin/audit-log?limit=501').expect(400);
    });
  });

  it('keeps newPhone numbers from colliding with the admin phones', () => {
    const phone = newPhone();
    expect([ADMIN_PHONE, ADMIN2_PHONE]).not.toContain(phone);
  });
});
