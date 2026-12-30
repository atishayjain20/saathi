import { addDays, toDate, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginAsAdmin, loginVerified, JPEG_BYTES, loginWithCompleteProfile, objectExists, putToStorage, resetDb, submitIdForReview, TestContext, uploadImage } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

describe('account deletion (e2e)', () => {
  let ctx: TestContext;
  let route: { sourceCityId: number; destCityId: number };
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
  });
  afterAll(() => ctx.app.close());

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
    patch: (path: string) => ctx.http().patch(path).set(bearer(who.accessToken)),
  });
  const postTrip = async (who: Session) =>
    (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;

  const swipe = (who: Session, tripId: string, targetTripId: string) =>
    api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action: 'LIKE' });
  // `first` likes first; the second like completes the match and returns its id.
  const match = async (first: Session, firstTrip: string, second: Session, secondTrip: string) => {
    await swipe(first, firstTrip, secondTrip).expect(201);
    return (await swipe(second, secondTrip, firstTrip).expect(201)).body.requestId as string;
  };

  it('wipes the profile, ends sessions, closes trips, cancels matches, deletes swipes and the files', async () => {
    const user = await loginWithCompleteProfile(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
    const idImageKey = await submitIdForReview(ctx, user);
    await ctx.prisma.user.update({ where: { id: user.user.id }, data: { verificationStatus: 'APPROVED' } });
    const partner = await loginVerified(ctx, { gender: 'MALE', name: 'Partner Pran' });
    const ownTrip = await postTrip(user);
    const partnerTrip = await postTrip(partner);
    const accepted = await match(user, ownTrip, partner, partnerTrip);
    expect(await ctx.prisma.swipe.count()).toBe(2);
    await api(user).post(`/requests/${accepted}/messages`).send({ body: 'See you there' }).expect(201);
    const before = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
    expect(await objectExists(before.photoKey!)).toBe(true);
    expect(await objectExists(idImageKey)).toBe(true);
    expect(before.selfieKey).toEqual(expect.any(String));
    expect(before.selfiePose).toEqual(expect.any(String));
    expect(await objectExists(before.selfieKey!)).toBe(true);
    // A selfie that was uploaded but never submitted is wiped too (the whole selfies/<id>/ folder goes).
    const abandonedSelfie = await uploadImage(ctx, user.accessToken, '/me/id-verification/selfie-upload-url');
    expect(await objectExists(abandonedSelfie)).toBe(true);

    await api(user).delete('/me').expect(204);

    const row = await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } });
    expect(row).toMatchObject({
      deletedAt: expect.any(Date),
      phone: null,
      name: null,
      bio: null,
      dob: null,
      gender: null,
      homeCityId: null,
      languages: [],
      photoKey: null,
      photoEtag: null,
      idImageKey: null,
      idImageEtag: null,
      selfieKey: null,
      selfieEtag: null,
      selfiePose: null,
      idNumberMasked: null,
      idType: null,
      verificationStatus: 'NONE',
    });
    expect(await ctx.prisma.refreshToken.count({ where: { userId: user.user.id, revokedAt: null } })).toBe(0);
    expect((await ctx.prisma.trip.findUniqueOrThrow({ where: { id: ownTrip } })).status).toBe('CLOSED');
    expect(await ctx.prisma.swipe.count()).toBe(0);
    expect((await ctx.prisma.request.findUniqueOrThrow({ where: { id: accepted } })).status).toBe('CANCELLED');
    expect(await ctx.prisma.message.count({ where: { senderId: user.user.id } })).toBe(1); // messages stay
    expect(await objectExists(before.photoKey!)).toBe(false);
    expect(await objectExists(idImageKey)).toBe(false);
    expect(await objectExists(before.selfieKey!)).toBe(false);
    expect(await objectExists(abandonedSelfie)).toBe(false);
  });

  it('deletes the album photos of the person, rows and files, and keeps the other person\u2019s', async () => {
    const user = await loginVerified(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
    const partner = await loginVerified(ctx, { gender: 'MALE', name: 'Partner Pran' });
    const [ownTrip, partnerTrip] = [await postTrip(user), await postTrip(partner)];
    const requestId = await match(user, ownTrip, partner, partnerTrip);
    await ctx.prisma.trip.updateMany({ where: { id: { in: [ownTrip, partnerTrip] } }, data: { dateFrom: toDate(day(0)) } });
    const addPhoto = async (who: Session) => {
      const { body } = await api(who).post(`/requests/${requestId}/album/upload-url`).send({ contentType: 'image/jpeg', contentLength: JPEG_BYTES.length }).expect(200);
      expect((await putToStorage(body.uploadUrl, 'image/jpeg', JPEG_BYTES)).status).toBe(200);
      await api(who).post(`/requests/${requestId}/album/photos`).send({ key: body.key }).expect(201);
      return body.key as string;
    };
    const [mine, theirs] = [await addPhoto(user), await addPhoto(partner)];
    // A file that was uploaded but never confirmed is wiped too (the whole albums/<id>/ folder goes).
    const abandoned = (await api(user).post(`/requests/${requestId}/album/upload-url`).send({ contentType: 'image/jpeg', contentLength: JPEG_BYTES.length }).expect(200)).body;
    await putToStorage(abandoned.uploadUrl, 'image/jpeg', JPEG_BYTES);
    expect(await objectExists(mine)).toBe(true);

    await api(user).delete('/me').expect(204);

    expect(await ctx.prisma.albumPhoto.findMany({ select: { uploaderId: true } })).toEqual([{ uploaderId: partner.user.id }]);
    expect(await objectExists(mine)).toBe(false);
    expect(await objectExists(abandoned.key)).toBe(false);
    expect(await objectExists(theirs)).toBe(true);
    expect((await api(partner).get(`/requests/${requestId}/album`).expect(200)).body.photos).toHaveLength(1);
  });

  it('wipes the optional profile details: habits, interests, prompts and the Instagram handle, and the match no longer shows the handle', async () => {
    const user = await loginVerified(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
    const partner = await loginVerified(ctx, { gender: 'MALE', name: 'Partner Pran' });
    await api(user)
      .patch('/me')
      .send({
        travelStyle: 'LUXURY',
        sleepHabit: 'NIGHT_OWL',
        smoking: 'NO',
        drinking: 'YES',
        interests: ['FOOD', 'BEACHES'],
        instagram: 'leaving.lata',
        prompts: [{ promptId: 'ASK_ME', answer: 'Trains' }],
      })
      .expect(200);
    const requestId = await match(user, await postTrip(user), partner, await postTrip(partner));
    expect((await api(partner).get(`/requests/${requestId}`).expect(200)).body.otherInstagram).toBe('leaving.lata');

    await api(user).delete('/me').expect(204);

    expect(await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).toMatchObject({
      travelStyle: null,
      sleepHabit: null,
      smoking: null,
      drinking: null,
      interests: [],
      instagram: null,
      prompts: [],
    });
    expect((await api(partner).get(`/requests/${requestId}`).expect(200)).body.otherInstagram).toBeNull();
  });

  it('refuses the old tokens (401) and a second delete', async () => {
    const user = await loginVerified(ctx);
    await api(user).delete('/me').expect(204);

    await api(user).get('/me').expect(401);
    await api(user).delete('/me').expect(401);
    await ctx.http().post('/auth/refresh').send({ refreshToken: user.refreshToken }).expect(401);
    await ctx.http().delete('/me').expect(401);
  });

  it('lets the same phone sign up again as a new account (terms needed again), but not a banned phone', async () => {
    const user = await loginVerified(ctx);
    await api(user).delete('/me').expect(204);

    const again = await login(ctx, user.phone);
    expect(again.isNewUser).toBe(true);
    expect(again.user.id).not.toBe(user.user.id);

    // A BannedPhone row outlives the account: deleting it must not free a banned number.
    const banned = await loginVerified(ctx);
    await ctx.prisma.bannedPhone.create({ data: { phone: banned.phone } });
    await api(banned).delete('/me').expect(204);
    await ctx.http().post('/auth/otp/request').send({ phone: banned.phone }).expect(403);
  });

  it('hides the deleted user from decks, and shows the counterpart a name-less user in the match list', async () => {
    const user = await loginVerified(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
    const partner = await loginVerified(ctx, { gender: 'MALE' });
    const watcher = await loginVerified(ctx, { gender: 'MALE', name: 'Watching Wasim' });
    const trip = await postTrip(user);
    const partnerTrip = await postTrip(partner);
    const watcherTrip = await postTrip(watcher);
    const id = await match(partner, partnerTrip, user, trip);
    const deck = async () => ((await api(watcher).get(`/trips/${watcherTrip}/deck`).expect(200)).body.items as { id: string }[]).map((t) => t.id);
    expect(await deck()).toContain(trip);

    await api(user).delete('/me').expect(204);

    expect(await deck()).not.toContain(trip);
    const list = await api(partner).get('/requests').expect(200);
    expect(list.body.find((r: { id: string }) => r.id === id)).toMatchObject({
      status: 'CANCELLED',
      otherUser: { id: user.user.id, name: null, age: null, gender: null, photoUrl: null, verified: false },
    });
    const detail = await api(partner).get(`/requests/${id}`).expect(200);
    expect(detail.body.otherPhone).toBeNull();
  });

  describe('free text, bans and sign-in codes', () => {
    // One login: the OTP limit is 3 per 10 minutes per phone.
    let admin: Awaited<ReturnType<typeof loginAsAdmin>>;
    beforeAll(async () => {
      admin = await loginAsAdmin(ctx);
    });

    it('blanks the comment of every review written by or about the deleted user, keeps the stars, and leaves other reviews alone', async () => {
      const user = await loginVerified(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
      const partner = await loginVerified(ctx, { gender: 'MALE', name: 'Partner Pran' });
      const bystander = await loginVerified(ctx, { gender: 'MALE', name: 'Bystander Bala' });
      const requestId = await match(user, await postTrip(user), partner, await postTrip(partner));
      await api(user).post(`/requests/${requestId}/messages`).send({ body: 'Hello' }).expect(201);
      await api(partner).post(`/requests/${requestId}/messages`).send({ body: 'Hi' }).expect(201);
      // The trip has ended.
      await ctx.prisma.trip.updateMany({ where: { ownerId: { in: [user.user.id, partner.user.id] } }, data: { dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-2)}T00:00:00Z`) } });
      await api(user).post(`/requests/${requestId}/review`).send({ stars: 2, comment: 'By the deleted user' }).expect(201);
      await api(partner).post(`/requests/${requestId}/review`).send({ stars: 4, comment: 'About the deleted user' }).expect(201);
      const trip = await ctx.prisma.trip.create({ data: { ownerId: bystander.user.id, ...route, dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-2)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' } });
      const other = await ctx.prisma.request.create({ data: { tripId: trip.id, fromUserId: partner.user.id, toUserId: bystander.user.id, status: 'ACCEPTED' } });
      await ctx.prisma.review.create({ data: { requestId: other.id, reviewerId: partner.user.id, revieweeId: bystander.user.id, stars: 5, comment: 'Unrelated' } });

      await api(user).delete('/me').expect(204);

      const rows = await ctx.prisma.review.findMany({ where: { requestId: { in: [requestId, other.id] } }, orderBy: { stars: 'asc' } });
      expect(rows.map((row) => [row.stars, row.comment])).toEqual([
        [2, null],
        [4, null],
        [5, 'Unrelated'],
      ]);
    });

    it('blanks the messages, trip note and notifications of the deleted user, deletes their sign-in codes, and keeps reports', async () => {
      const user = await loginVerified(ctx, { gender: 'FEMALE', name: 'Leaving Lata' });
      const partner = await loginVerified(ctx, { gender: 'MALE', name: 'Partner Pran' });
      const trip = (
        await api(user)
          .post('/trips')
          .send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', note: 'My private trip note' })
          .expect(201)
      ).body.id;
      const requestId = await match(partner, await postTrip(partner), user, trip);
      await api(user).post(`/requests/${requestId}/messages`).send({ body: 'Secret words' }).expect(201);
      await api(partner).post(`/requests/${requestId}/messages`).send({ body: 'Pran answers' }).expect(201);
      await api(partner).post('/reports').send({ reportedUserId: user.user.id, reason: 'SPAM' }).expect(201);
      expect(await ctx.prisma.notification.count({ where: { userId: user.user.id } })).toBeGreaterThan(0);
      expect(await ctx.prisma.otpCode.count({ where: { phone: user.phone } })).toBeGreaterThan(0);

      await api(user).delete('/me').expect(204);

      expect((await ctx.prisma.trip.findUniqueOrThrow({ where: { id: trip } })).note).toBeNull();
      const messages = await ctx.prisma.message.findMany({ where: { requestId }, orderBy: { createdAt: 'asc' } });
      expect(messages.map((m) => [m.body, Boolean(m.deletedAt)])).toEqual([['', true], ['Pran answers', false]]);
      expect(await ctx.prisma.notification.count({ where: { userId: user.user.id } })).toBe(0);
      expect(await ctx.prisma.otpCode.count({ where: { phone: user.phone } })).toBe(0);
      expect(await ctx.prisma.report.count({ where: { reportedUserId: user.user.id } })).toBe(1);
    });

    it('keeps a number banned after the account was deleted: report, delete, ban, and the same phone cannot sign up (403)', async () => {
      const user = await loginVerified(ctx, { name: 'Troublemaker' });
      const reporter = await loginVerified(ctx);
      const reportId = (await api(reporter).post('/reports').send({ reportedUserId: user.user.id, reason: 'HARASSMENT' }).expect(201)).body.id;
      await api(user).delete('/me').expect(204);
      // Signing up again is still possible until the founders decide.
      await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(204);
      const earlierCode = ctx.sms.codes.get(user.phone);

      await api(admin).post(`/admin/reports/${reportId}/resolve`).send({ action: 'BAN' }).expect(204);

      const request = await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(403);
      expect(request.body.code).toBe('ACCOUNT_SUSPENDED');
      const verify = await ctx.http().post('/auth/otp/verify').send({ phone: user.phone, code: earlierCode, acceptTerms: true }).expect(403);
      expect(verify.body.code).toBe('ACCOUNT_SUSPENDED');

      // Unbanning the deleted account frees the number again.
      await api(admin).post(`/admin/users/${user.user.id}/unban`).expect(204);
      await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(204);
    });

    it('bans the new account of a deleted user when the old one is banned: same number, B is locked out and cannot refresh', async () => {
      const a = await loginVerified(ctx, { name: 'Old Account' });
      const reporter = await loginVerified(ctx);
      const reportId = (await api(reporter).post('/reports').send({ reportedUserId: a.user.id, reason: 'HARASSMENT' }).expect(201)).body.id;
      await api(a).delete('/me').expect(204);
      const b = await login(ctx, a.phone); // the same number signs up again as a new account
      expect(b.user.id).not.toBe(a.user.id);
      await api(b).get('/me').expect(200);

      await api(admin).post(`/admin/reports/${reportId}/resolve`).send({ action: 'BAN' }).expect(204);

      const me = await api(b).get('/me').expect(403);
      expect(me.body.code).toBe('ACCOUNT_SUSPENDED');
      const refresh = await ctx.http().post('/auth/refresh').send({ refreshToken: b.refreshToken }).expect(403);
      expect(refresh.body.code).toBe('ACCOUNT_SUSPENDED');
      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: b.user.id } })).bannedAt).toEqual(expect.any(Date));
      expect(await ctx.prisma.auditLog.count({ where: { action: 'USER_BANNED', targetUserId: b.user.id } })).toBe(1);
    });

    it('unban also removes an old phone-only BannedPhone row of the user', async () => {
      const user = await loginVerified(ctx);
      await api(admin).post(`/admin/users/${user.user.id}/ban`).send({ reason: 'Spam account' }).expect(204);
      await ctx.prisma.bannedPhone.updateMany({ where: { phone: user.phone }, data: { phoneHash: null } }); // how rows looked before hashes existed

      await api(admin).post(`/admin/users/${user.user.id}/unban`).expect(204);

      expect(await ctx.prisma.bannedPhone.count({ where: { phone: user.phone } })).toBe(0);
      await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(204);
    });

    it('lets a banned user delete their own account (204) while the ban still holds for the number', async () => {
      const user = await loginVerified(ctx);
      await api(admin).post(`/admin/users/${user.user.id}/ban`).send({ reason: 'Spam account' }).expect(204);
      const suspended = await api(user).get('/me').expect(403);
      expect(suspended.body.code).toBe('ACCOUNT_SUSPENDED');

      await api(user).delete('/me').expect(204);

      expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: user.user.id } })).deletedAt).toEqual(expect.any(Date));
      await api(user).get('/me').expect(401);
      await ctx.http().post('/auth/otp/request').send({ phone: user.phone }).expect(403);
    });

    it('removes sign-in codes older than 48 hours when a new code is requested', async () => {
      const phone = '+919000000001';
      await ctx.prisma.otpCode.create({ data: { phone, codeHash: 'x', expiresAt: new Date(), createdAt: new Date(Date.now() - 49 * 60 * 60 * 1000) } });
      await ctx.prisma.otpCode.create({ data: { phone, codeHash: 'y', expiresAt: new Date(), createdAt: new Date(Date.now() - 47 * 60 * 60 * 1000) } });

      await ctx.http().post('/auth/otp/request').send({ phone: '+919000000002' }).expect(204);

      expect((await ctx.prisma.otpCode.findMany({ where: { phone } })).map((c) => c.codeHash)).toEqual(['y']);
    });
  });
});
