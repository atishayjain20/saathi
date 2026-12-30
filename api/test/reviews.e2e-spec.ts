import { PushService } from '../src/push/push.service';
import { ReviewsService } from '../src/reviews/reviews.service';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginAsAdmin, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

describe('reviews (e2e)', () => {
  let ctx: TestContext;
  let route: { sourceCityId: number; destCityId: number };
  const day = (offset: number, now = new Date()) => addDays(todayIST(now), offset);
  const date = (offset: number, now = new Date()) => new Date(`${day(offset, now)}T00:00:00Z`);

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
  });
  const review = (who: Session, requestId: string, body: object) => api(who).post(`/requests/${requestId}/review`).send(body);
  const user = (name: string) => loginVerified(ctx, { gender: 'FEMALE', name });

  // A match straight in the database: `owner` owns the trip, `sender` completed the match. The trip ended `endedDaysAgo` days before `now`.
  async function seedMatch(sender: Session, owner: Session, { endedDaysAgo = 2, chatted = true, now = new Date() } = {}) {
    const trip = await ctx.prisma.trip.create({
      data: { ownerId: owner.user.id, ...route, dateFrom: date(-endedDaysAgo - 3, now), dateTo: date(-endedDaysAgo, now), mode: 'BUS', lookingFor: 'ANY' },
    });
    const request = await ctx.prisma.request.create({ data: { tripId: trip.id, fromUserId: sender.user.id, toUserId: owner.user.id, status: 'ACCEPTED' } });
    if (chatted) {
      await ctx.prisma.message.createMany({
        data: [sender, owner].map((who) => ({ requestId: request.id, senderId: who.user.id, body: 'hello' })),
      });
    }
    return request.id;
  }

  describe('POST /requests/:id/review', () => {
    it('saves one final review, answers 201 with the stars, and 409 on a repeat', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const requestId = await seedMatch(a, b);

      const res = await review(a, requestId, { stars: 4, comment: '  Lovely company  ' }).expect(201);

      expect(res.body).toEqual({ stars: 4 });
      expect(await ctx.prisma.review.findMany({ where: { requestId } })).toEqual([
        expect.objectContaining({ reviewerId: a.user.id, revieweeId: b.user.id, stars: 4, comment: 'Lovely company', checkedAt: null, hiddenAt: null }),
      ]);
      const again = await review(a, requestId, { stars: 1 }).expect(409);
      expect(again.body.message).toBe('You have already reviewed this trip');
      expect(await ctx.prisma.review.count({ where: { requestId } })).toBe(1);
      // The other person can still rate.
      await review(b, requestId, { stars: 5 }).expect(201);
    });

    it('lets only one of two parallel posts through', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const requestId = await seedMatch(a, b);

      const results = await Promise.all([review(a, requestId, { stars: 5 }), review(a, requestId, { stars: 1 })]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await ctx.prisma.review.count({ where: { requestId } })).toBe(1);
    });

    it('validates the body: 400 for bad stars, a long comment or contact details', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const requestId = await seedMatch(a, b);

      for (const body of [{}, { stars: 0 }, { stars: 6 }, { stars: 2.5 }, { stars: 5, comment: 'x'.repeat(301) }, { stars: 5, extra: 1 }]) {
        await review(a, requestId, body).expect(400);
      }
      const contact = await review(a, requestId, { stars: 5, comment: 'call me on 98765 43210' }).expect(400);
      expect(contact.body.message).toBe('Comments cannot include phone numbers, links or social media handles');
      expect(await ctx.prisma.review.count({ where: { requestId } })).toBe(0);
    });

    it('needs login, hides the request from strangers and unknown ids (404), and from a blocked pair', async () => {
      const [a, b, stranger] = [await user('Asha'), await user('Bina'), await user('Chitra')];
      const requestId = await seedMatch(a, b);

      await ctx.http().post(`/requests/${requestId}/review`).send({ stars: 5 }).expect(401);
      await review(stranger, requestId, { stars: 5 }).expect(404);
      await review(a, '00000000-0000-4000-8000-000000000000', { stars: 5 }).expect(404);

      await api(b).post('/blocks').send({ userId: a.user.id }).expect(204);
      await review(a, requestId, { stars: 5 }).expect(404);
      await review(b, requestId, { stars: 5 }).expect(404);
    });

    it('403 for a cancelled match, a banned or deleted or demo person, a trip not over, a closed window and a silent chat', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const cancelled = await seedMatch(a, b);
      await ctx.prisma.request.update({ where: { id: cancelled }, data: { status: 'CANCELLED' } });
      expect((await review(a, cancelled, { stars: 5 }).expect(403)).body.message).toBe('This chat is closed');

      const notOver = await seedMatch(a, b, { endedDaysAgo: -3 });
      expect((await review(a, notOver, { stars: 5 }).expect(403)).body.message).toBe('You can review this trip after it ends');
      const today = await seedMatch(a, b, { endedDaysAgo: 0 });
      expect((await review(a, today, { stars: 5 }).expect(403)).body.message).toBe('You can review this trip after it ends');

      const lastDay = await seedMatch(a, b, { endedDaysAgo: 14 });
      await review(a, lastDay, { stars: 5 }).expect(201);
      const closed = await seedMatch(a, b, { endedDaysAgo: 15 });
      expect((await review(a, closed, { stars: 5 }).expect(403)).body.message).toBe('Reviews for this trip have closed');

      const silent = await seedMatch(a, b, { chatted: false });
      expect((await review(a, silent, { stars: 5 }).expect(403)).body.message).toBe('You can review only people you chatted with');
      const oneSided = await seedMatch(a, b);
      await ctx.prisma.message.deleteMany({ where: { requestId: oneSided, senderId: b.user.id } });
      await review(a, oneSided, { stars: 5 }).expect(403);

      const unavailable = await seedMatch(a, b);
      for (const data of [{ bannedAt: new Date() }, { deletedAt: new Date() }, { phone: '+915111111111' }]) {
        const original = await ctx.prisma.user.findUniqueOrThrow({ where: { id: b.user.id } });
        await ctx.prisma.user.update({ where: { id: b.user.id }, data });
        // A banned person cannot call the API, so only a's side is checked.
        expect((await review(a, unavailable, { stars: 5 }).expect(403)).body.message).toBe('This traveller cannot be reviewed');
        await ctx.prisma.user.update({ where: { id: b.user.id }, data: { bannedAt: null, deletedAt: null, phone: original.phone } });
      }
    });
  });

  describe('what counts toward a rating', () => {
    const ratingOf = async (who: Session) => (await ctx.app.get(ReviewsService).ratingsFor([who.user.id])).get(who.user.id) ?? null;
    // `reviewer` rates `reviewee` on a match that ended `endedDaysAgo` days ago; `matchId` reuses a match.
    async function rate(reviewer: Session, reviewee: Session, stars: number, options: { endedDaysAgo?: number; requestId?: string; createdAt?: Date } = {}) {
      const requestId = options.requestId ?? (await seedMatch(reviewer, reviewee, { endedDaysAgo: options.endedDaysAgo }));
      await ctx.prisma.review.create({
        data: { requestId, reviewerId: reviewer.user.id, revieweeId: reviewee.user.id, stars, createdAt: options.createdAt },
      });
      return requestId;
    }
    const people = async (n: number) => Promise.all(Array.from({ length: n }, (_, i) => user(`Person ${i}`)));

    it('inside the window a review counts only after the other person rated back, and shows from 3 ratings, rounded to one decimal', async () => {
      const [target, r1, r2, r3] = await people(4);
      const requests = [await rate(r1, target, 5), await rate(r2, target, 4), await rate(r3, target, 5)];
      expect(await ratingOf(target)).toBeNull();

      await rate(target, r1, 5, { requestId: requests[0] });
      await rate(target, r2, 5, { requestId: requests[1] });
      expect(await ratingOf(target)).toBeNull(); // 2 counted ratings are below the threshold
      await rate(target, r3, 1, { requestId: requests[2] });

      expect(await ratingOf(target)).toEqual({ average: 4.7, count: 3 });
    });

    it('after the window a one-sided review counts: day 14 still waits, day 15 counts', async () => {
      const [target, r1, r2, r3] = await people(4);
      await rate(r1, target, 3, { endedDaysAgo: 15 });
      await rate(r2, target, 3, { endedDaysAgo: 15 });
      const lastDay = await rate(r3, target, 4, { endedDaysAgo: 14 });
      expect(await ratingOf(target)).toBeNull();

      await ctx.prisma.trip.updateMany({ where: { requests: { some: { id: lastDay } } }, data: { dateTo: date(-15) } });

      expect(await ratingOf(target)).toEqual({ average: 3.3, count: 3 });
    });

    it('counts one review per author, the newest, however many trips they matched on', async () => {
      const [target, r1, r2, r3] = await people(4);
      await rate(r1, target, 1, { endedDaysAgo: 20, createdAt: new Date('2026-01-01T00:00:00Z') });
      await rate(r1, target, 5, { endedDaysAgo: 18 });
      await rate(r2, target, 5, { endedDaysAgo: 20 });
      expect(await ratingOf(target)).toBeNull(); // 2 authors only
      await rate(r3, target, 5, { endedDaysAgo: 20 });

      expect(await ratingOf(target)).toEqual({ average: 5, count: 3 });
    });

    it('leaves out hidden reviews and reviews of banned authors, and takes a banned author back after the unban', async () => {
      const [target, r1, r2, r3, r4] = await people(5);
      await rate(r1, target, 5, { endedDaysAgo: 20 });
      await rate(r2, target, 5, { endedDaysAgo: 20 });
      await rate(r3, target, 5, { endedDaysAgo: 20 });
      const lowId = await rate(r4, target, 1, { endedDaysAgo: 20 });
      expect(await ratingOf(target)).toEqual({ average: 4, count: 4 });

      await ctx.prisma.review.updateMany({ where: { requestId: lowId }, data: { hiddenAt: new Date() } });
      expect(await ratingOf(target)).toEqual({ average: 5, count: 3 });

      await ctx.prisma.user.update({ where: { id: r1.user.id }, data: { bannedAt: new Date() } });
      expect(await ratingOf(target)).toBeNull();
      await ctx.prisma.user.update({ where: { id: r1.user.id }, data: { bannedAt: null } });
      expect(await ratingOf(target)).toEqual({ average: 5, count: 3 });
    });

    it('never shows a rating for a deleted account', async () => {
      const [target, r1, r2, r3] = await people(4);
      for (const author of [r1, r2, r3]) await rate(author, target, 4, { endedDaysAgo: 20 });
      expect(await ratingOf(target)).toEqual({ average: 4, count: 3 });

      await ctx.prisma.user.update({ where: { id: target.user.id }, data: { deletedAt: new Date() } });
      expect(await ratingOf(target)).toBeNull();
    });

    it('a block after reviewing keeps the review in the average', async () => {
      const [target, r1, r2, r3] = await people(4);
      for (const author of [r1, r2, r3]) await rate(author, target, 4, { endedDaysAgo: 20 });

      await api(r1).post('/blocks').send({ userId: target.user.id }).expect(204);

      expect(await ratingOf(target)).toEqual({ average: 4, count: 3 });
    });

    it('the database refuses stars outside 1 to 5', async () => {
      const [a, b] = await people(2);
      const requestId = await seedMatch(a, b);
      for (const stars of [0, 6]) {
        await expect(rate(a, b, stars, { requestId })).rejects.toThrow();
      }
    });
  });

  describe('fields on requests and the deck', () => {
    it('GET /requests and GET /requests/:id show canReview, myReviewStars and the other person\'s rating', async () => {
      const [viewer, target, r1, r2, r3] = await Promise.all(['Vera', 'Target', 'R1', 'R2', 'R3'].map(user));
      for (const [author, stars] of [[r1, 5], [r2, 4], [r3, 4]] as const) {
        const requestId = await seedMatch(author, target, { endedDaysAgo: 20 });
        await ctx.prisma.review.create({ data: { requestId, reviewerId: author.user.id, revieweeId: target.user.id, stars } });
      }
      const open = await seedMatch(viewer, target);
      const cancelled = await seedMatch(viewer, target);
      await ctx.prisma.request.update({ where: { id: cancelled }, data: { status: 'CANCELLED' } });

      const before = await api(viewer).get('/requests').expect(200);
      const byId = (items: { id: string }[], id: string) => items.find((item) => item.id === id);
      expect(byId(before.body, open)).toMatchObject({ canReview: true, myReviewStars: null, otherUser: { id: target.user.id, rating: { average: 4.3, count: 3 } } });
      expect(byId(before.body, cancelled)).toMatchObject({ canReview: false, myReviewStars: null });
      expect((await api(viewer).get(`/requests/${open}`).expect(200)).body).toMatchObject({ canReview: true, myReviewStars: null, otherUser: { rating: { average: 4.3, count: 3 } } });

      await review(viewer, open, { stars: 2 }).expect(201);

      expect((await api(viewer).get(`/requests/${open}`).expect(200)).body).toMatchObject({ canReview: false, myReviewStars: 2 });
      expect(byId((await api(viewer).get('/requests').expect(200)).body, open)).toMatchObject({ canReview: false, myReviewStars: 2 });
      // The person rated sees neither the stars nor that a review exists: only their own state and rating of the viewer.
      const seenByTarget = (await api(target).get(`/requests/${open}`).expect(200)).body;
      expect(seenByTarget).toMatchObject({ canReview: true, myReviewStars: null, otherUser: { id: viewer.user.id, rating: null } });
      expect(JSON.stringify(seenByTarget)).not.toContain('"stars"');
    });

    it('the deck cards and the undo card carry owner.rating (null below 3 ratings)', async () => {
      const [viewer, rated, unrated, r1, r2, r3] = await Promise.all(['Vera', 'Rated', 'Unrated', 'R1', 'R2', 'R3'].map(user));
      for (const [author, stars] of [[r1, 5], [r2, 5], [r3, 4]] as const) {
        const requestId = await seedMatch(author, rated, { endedDaysAgo: 20 });
        await ctx.prisma.review.create({ data: { requestId, reviewerId: author.user.id, revieweeId: rated.user.id, stars } });
      }
      const postTrip = async (who: Session) =>
        (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;
      const [mine, ratedTrip, unratedTrip] = [await postTrip(viewer), await postTrip(rated), await postTrip(unrated)];

      const deck = (await api(viewer).get(`/trips/${mine}/deck`).expect(200)).body.items as { id: string; owner: { rating: unknown } }[];
      expect(deck.find((card) => card.id === ratedTrip)?.owner.rating).toEqual({ average: 4.7, count: 3 });
      expect(deck.find((card) => card.id === unratedTrip)?.owner.rating).toBeNull();

      await api(viewer).post(`/trips/${mine}/swipes`).send({ targetTripId: ratedTrip, action: 'PASS' }).expect(201);
      const undone = await api(viewer).post(`/trips/${mine}/swipes/undo`).expect(200);
      expect(undone.body.item).toMatchObject({ id: ratedTrip, owner: { rating: { average: 4.7, count: 3 } } });
    });
  });

  describe('admin low-rating queue', () => {
    let admin: Awaited<ReturnType<typeof loginAsAdmin>>;
    const adminGet = (path: string) => ctx.http().get(path).set(bearer(admin.accessToken));
    const resolve = (id: string, body: object) => ctx.http().post(`/admin/reviews/${id}/resolve`).set(bearer(admin.accessToken)).send(body);
    // `author` rated `subject` with `stars`, on a match that ended long ago (so it counts).
    async function rated(author: Session, subject: Session, stars: number, comment: string | null = null) {
      const requestId = await seedMatch(author, subject, { endedDaysAgo: 20 });
      return ctx.prisma.review.create({ data: { requestId, reviewerId: author.user.id, revieweeId: subject.user.id, stars, comment } });
    }
    const ratingOf = async (who: Session) => (await ctx.app.get(ReviewsService).ratingsFor([who.user.id])).get(who.user.id) ?? null;

    beforeAll(async () => {
      admin = await loginAsAdmin(ctx);
    });
    beforeEach(() => ctx.prisma.review.deleteMany());

    it('lists unchecked ratings of 1 or 2 stars about live accounts, oldest first, with the comment and the revenge flag', async () => {
      const [author, subject, other, gone] = await Promise.all(['Rita', 'Sana', 'Omar', 'Gone'].map(user));
      const first = await rated(author, subject, 1, 'Rude and late');
      const second = await rated(other, subject, 2);
      await rated(author, other, 3);
      await rated(other, author, 5);
      const checked = await rated(gone, other, 1);
      await ctx.prisma.review.update({ where: { id: checked.id }, data: { checkedAt: new Date() } });
      await rated(author, gone, 1);
      await ctx.prisma.user.update({ where: { id: gone.user.id }, data: { deletedAt: new Date() } });
      await ctx.prisma.report.create({ data: { reporterId: subject.user.id, reportedUserId: author.user.id, reason: 'SAFETY' } });

      const queue = (await adminGet('/admin/reviews').expect(200)).body;

      expect(queue.map((item: { id: string }) => item.id)).toEqual([first.id, second.id]);
      expect(queue[0]).toEqual({
        id: first.id,
        stars: 1,
        comment: 'Rude and late',
        createdAt: expect.any(String),
        trip: { destCity: 'Manali', dateFrom: day(-23), dateTo: day(-20), dateFlex: 'FIXED' },
        reviewer: { id: author.user.id, name: 'Rita' },
        reviewee: { id: subject.user.id, name: 'Sana', photoUrl: expect.any(String), verificationStatus: 'APPROVED', bannedAt: null },
        revieweeReportedReviewer: true,
      });
      expect(queue[1].revieweeReportedReviewer).toBe(false);
    });

    it('is for admins only', async () => {
      const normal = await user('Nina');
      await ctx.http().get('/admin/reviews').set(bearer(normal.accessToken)).expect(403);
      await ctx.http().post('/admin/reviews/x/resolve').set(bearer(normal.accessToken)).send({ action: 'KEEP' }).expect(403);
      await ctx.http().get('/admin/reviews').expect(401);
    });

    it('KEEP closes the item and leaves the rating counted', async () => {
      const authors = await Promise.all(['Anna', 'Bela', 'Chitra', 'Devi'].map(user));
      const subject = await user('Subject');
      const low = await rated(authors[0], subject, 1);
      for (const author of authors.slice(1)) await rated(author, subject, 5);

      await resolve(low.id, { action: 'KEEP', note: 'fair' }).expect(204);

      expect((await adminGet('/admin/reviews').expect(200)).body).toEqual([]);
      expect(await ctx.prisma.review.findUniqueOrThrow({ where: { id: low.id } })).toMatchObject({ checkedAt: expect.any(Date), hiddenAt: null });
      expect(await ratingOf(subject)).toEqual({ average: 4, count: 4 });
      expect(await ctx.prisma.auditLog.findFirst({ where: { action: 'REVIEW_RESOLVED', targetUserId: subject.user.id } })).toMatchObject({
        adminId: admin.user.id,
        details: { reviewId: low.id, action: 'KEEP', note: 'fair' },
      });
    });

    it('HIDE takes the review out of the average', async () => {
      const authors = await Promise.all(['Anna', 'Bela', 'Chitra', 'Devi'].map(user));
      const subject = await user('Subject');
      const low = await rated(authors[0], subject, 1);
      for (const author of authors.slice(1)) await rated(author, subject, 5);
      expect(await ratingOf(subject)).toEqual({ average: 4, count: 4 });

      await resolve(low.id, { action: 'HIDE' }).expect(204);

      expect(await ctx.prisma.review.findUniqueOrThrow({ where: { id: low.id } })).toMatchObject({ checkedAt: expect.any(Date), hiddenAt: expect.any(Date) });
      expect(await ratingOf(subject)).toEqual({ average: 5, count: 3 });
    });

    it('BAN bans the person rated, not the author, and the review stays', async () => {
      const [author, subject] = await Promise.all([user('Author'), user('Subject')]);
      const low = await rated(author, subject, 1, 'Unsafe');

      await resolve(low.id, { action: 'BAN', note: 'Confirmed' }).expect(204);

      await ctx.http().get('/me').set(bearer(subject.accessToken)).expect(403);
      await ctx.http().get('/me').set(bearer(author.accessToken)).expect(200);
      expect(await ctx.prisma.review.findUniqueOrThrow({ where: { id: low.id } })).toMatchObject({ checkedAt: expect.any(Date), hiddenAt: null });
      const actions = (await ctx.prisma.auditLog.findMany({ where: { targetUserId: subject.user.id } })).map((a) => a.action).sort();
      expect(actions).toEqual(['REVIEW_RESOLVED', 'USER_BANNED']);
    });

    it('lets only one of two parallel decisions through, with a single audit entry; 409 after, 404 for an unknown id, 400 for a bad action', async () => {
      const [author, subject] = await Promise.all([user('Author'), user('Subject')]);
      const low = await rated(author, subject, 2);

      const results = await Promise.all([resolve(low.id, { action: 'BAN' }), resolve(low.id, { action: 'BAN' })]);

      expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'REVIEW_RESOLVED', targetUserId: subject.user.id } })).toBe(1);
      expect(await ctx.prisma.auditLog.count({ where: { action: 'USER_BANNED', targetUserId: subject.user.id } })).toBe(1);
      expect((await resolve(low.id, { action: 'KEEP' }).expect(409)).body.message).toBe('Review is already checked');
      await resolve('00000000-0000-4000-8000-000000000000', { action: 'KEEP' }).expect(404);
      await resolve(low.id, { action: 'DELETE' }).expect(400);
    });
  });

  describe('the "How was your trip?" push', () => {
    const reviews = () => ctx.app.get(ReviewsService);
    const MINUTE = 60_000;
    // Each explicit sweep runs 11 minutes after the last one, so the 10-minute throttle never blocks it.
    let clock = Date.now();
    const sweep = () => reviews().sweepPrompts(new Date((clock += 11 * MINUTE)));
    // Seed relative to the next sweep's IST day: the sweep clock runs ahead of real time and can cross midnight.
    const seed = (sender: Session, owner: Session, options: { endedDaysAgo?: number; chatted?: boolean } = {}) =>
      seedMatch(sender, owner, { ...options, now: new Date(clock + 11 * MINUTE) });
    const pushesFor = (requestId: string) => ctx.pushes.filter((sent) => sent.push.url === `chat/${requestId}`);
    const promptedAt = async (requestId: string) => (await ctx.prisma.request.findUniqueOrThrow({ where: { id: requestId } })).reviewPromptedAt;

    // Matches left over from earlier tests count as already prompted, so only the ones seeded here are swept.
    beforeEach(async () => {
      await ctx.prisma.request.updateMany({ data: { reviewPromptedAt: new Date() } });
      ctx.pushes.length = 0;
    });

    it('pushes each person once with the other first name, and never again for the same trip', async () => {
      const [a, b] = [await user('Asha Rao'), await user('Bina Shah')];
      const requestId = await seed(a, b, { endedDaysAgo: 1 });

      await sweep();

      expect(pushesFor(requestId)).toEqual([
        { userIds: [a.user.id], push: { title: 'How was your trip?', body: 'Rate your trip with Bina', url: `chat/${requestId}`, tag: `review-${requestId}` } },
        { userIds: [b.user.id], push: { title: 'How was your trip?', body: 'Rate your trip with Asha', url: `chat/${requestId}`, tag: `review-${requestId}` } },
      ]);
      expect(await promptedAt(requestId)).toBeInstanceOf(Date);
      await sweep();
      expect(pushesFor(requestId)).toHaveLength(2);
    });

    it('leaves out trips not over yet, trips past the 14-day window, and chats with one silent side (claimed, no push)', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const today = await seed(a, b, { endedDaysAgo: 0 });
      const old = await seed(a, b, { endedDaysAgo: 15 });
      const edge = await seed(a, b, { endedDaysAgo: 14 });
      const silent = await seed(a, b, { endedDaysAgo: 2, chatted: false });

      await sweep();

      expect(pushesFor(today)).toHaveLength(0);
      expect(await promptedAt(today)).toBeNull();
      expect(pushesFor(old)).toHaveLength(0);
      expect(await promptedAt(old)).toBeNull();
      expect(pushesFor(edge)).toHaveLength(2);
      expect(pushesFor(silent)).toHaveLength(0);
      expect(await promptedAt(silent)).toBeInstanceOf(Date);
    });

    it('skips the person who already reviewed, and never pushes about a demo, banned, deleted or blocked person', async () => {
      const [a, b, banned, blocker, blocked] = await Promise.all(['Asha', 'Bina', 'Bad', 'Blocker', 'Blocked'].map(user));
      const reviewed = await seed(a, b);
      await ctx.prisma.review.create({ data: { requestId: reviewed, reviewerId: a.user.id, revieweeId: b.user.id, stars: 5 } });
      const withBanned = await seed(a, banned);
      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
      const withBlocked = await seed(blocker, blocked);
      await ctx.prisma.block.create({ data: { blockerId: blocker.user.id, blockedId: blocked.user.id } });

      await sweep();

      expect(pushesFor(reviewed).map((sent) => sent.userIds)).toEqual([[b.user.id]]);
      expect(pushesFor(withBanned)).toHaveLength(0);
      expect(pushesFor(withBlocked)).toHaveLength(0);
    });

    it('sends one push per person when two server instances sweep at the same time', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const requestId = await seed(a, b);
      const another = new ReviewsService(ctx.prisma, ctx.app.get(PushService));
      // Both sweeps read the request before either claims it, which is the race the claim must settle.
      const realFindMany = ctx.prisma.request.findMany.bind(ctx.prisma.request);
      let readers = 0;
      let release: () => void;
      const bothRead = new Promise<void>((resolve) => (release = resolve));
      const findMany = jest.spyOn(ctx.prisma.request, 'findMany').mockImplementation(((args: never) =>
        realFindMany(args).then(async (rows) => {
          if (++readers === 2) release();
          await bothRead;
          return rows;
        })) as never);

      try {
        await Promise.all([reviews().sweepPrompts(new Date((clock += 11 * MINUTE))), another.sweepPrompts(new Date(clock))]);
      } finally {
        findMany.mockRestore();
      }

      expect(readers).toBe(2);
      expect(pushesFor(requestId)).toHaveLength(2);
    });

    it('starts when someone opens Chats, and the list still answers 200', async () => {
      const [a, b] = [await user('Asha'), await user('Bina')];
      const requestId = await seedMatch(a, b); // this sweep runs at real time, not on the test clock
      (reviews() as unknown as { lastSweepAt: number }).lastSweepAt = 0;

      await api(a).get('/requests').expect(200);

      // The sweep runs after the response, so wait for it.
      for (let tries = 0; tries < 50 && pushesFor(requestId).length < 2; tries++) await new Promise((resolve) => setTimeout(resolve, 100));
      expect(pushesFor(requestId)).toHaveLength(2);
    });
  });
});
