import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, loginWithCompleteProfile, newPhone, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Gender = 'MALE' | 'FEMALE' | 'OTHER';

describe('swipes and the deck (e2e)', () => {
  let ctx: TestContext;
  let route: { sourceCityId: number; destCityId: number };
  let elsewhere: { sourceCityId: number; destCityId: number };
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  // Every test starts on an empty database, so decks only hold what the test made.
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
    elsewhere = { sourceCityId: await make('Delhi'), destCityId: await make('Goa') };
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
  });
  const user = (gender: Gender = 'FEMALE', name = 'Asha') => loginVerified(ctx, { gender, name });
  const tripBody = (overrides = {}) => ({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', ...overrides });
  const postTrip = async (who: Session, overrides = {}) => (await api(who).post('/trips').send(tripBody(overrides)).expect(201)).body.id as string;
  const deck = (who: Session, tripId: string, after?: string) => api(who).get(`/trips/${tripId}/deck`).query(after ? { after } : {});
  const deckIds = async (who: Session, tripId: string) => ((await deck(who, tripId).expect(200)).body.items as { id: string }[]).map((i) => i.id).sort();
  const swipe = (who: Session, tripId: string, targetTripId: string, action: 'LIKE' | 'PASS' = 'LIKE') =>
    api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action });
  // Two verified users with one trip each on the route.
  const pair = async (genders: [Gender, Gender] = ['FEMALE', 'MALE']) => {
    const a = await user(genders[0], 'Anita');
    const b = await user(genders[1], 'Bala');
    const trips = { tripA: await postTrip(a), tripB: await postTrip(b) };
    // Posting the second trip also tells the first owner about a new traveller; these tests are about matches and messages, so that row goes.
    await ctx.settle();
    await ctx.prisma.notification.deleteMany({ where: { type: 'NEW_TRAVELLER' } });
    return { a, b, ...trips };
  };
  const matchCount = () => ctx.prisma.request.count();

  describe('GET /trips/:tripId/deck', () => {
    it('answers 401 without login, 403 without a complete profile, 404 for another user\'s or an unknown trip, 400 for a closed or ended trip', async () => {
      const { a, b, tripA, tripB } = await pair();
      await ctx.http().get(`/trips/${tripA}/deck`).expect(401);
      const incomplete = await loginWithCompleteProfile(ctx).then(async (s) => {
        await ctx.prisma.user.update({ where: { id: s.user.id }, data: { languages: [] } });
        return s;
      });
      await api(incomplete).get(`/trips/${tripA}/deck`).expect(403).expect((res) => expect(res.body.message).toBe('Complete your profile first'));
      await deck(a, tripB).expect(404);
      await deck(b, tripA).expect(404);
      await deck(a, '11111111-1111-4111-8111-111111111111').expect(404);

      await api(a).post(`/trips/${tripA}/close`).expect(204);
      await deck(a, tripA).expect(400).expect((res) => expect(res.body.message).toBe('This trip is no longer open'));
      const ended = (await ctx.prisma.trip.create({
        data: { ownerId: b.user.id, ...route, dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-2)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
      })).id;
      await deck(b, ended).expect(400);
    });

    it('shows only same-destination (any starting city), overlapping, open, not-ended trips that are not mine, and never my own', async () => {
      const me = await user();
      const mine = await postTrip(me, { dateFrom: day(10), dateTo: day(12) });
      const other = await user('MALE', 'Other');
      const overlap = await postTrip(other, { dateFrom: day(12), dateTo: day(14) });
      await postTrip(other, { dateFrom: day(13), dateTo: day(14) }); // starts after mine ends
      await postTrip(other, { dateFrom: day(7), dateTo: day(9) }); // ends before mine starts
      const otherStart = await postTrip(other, { sourceCityId: elsewhere.sourceCityId }); // Delhi -> Manali: same destination
      await postTrip(other, elsewhere); // Delhi -> Goa: other destination
      await postTrip(other, { destCityId: elsewhere.destCityId }); // Jaipur -> Goa: same start, other destination
      const closed = await postTrip(other);
      await api(other).post(`/trips/${closed}/close`).expect(204);
      const ended = await ctx.prisma.trip.create({
        data: { ownerId: other.user.id, ...route, dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-2)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
      });
      const sameDay = await postTrip(other, { dateFrom: day(8), dateTo: day(10) });

      expect(await deckIds(me, mine)).toEqual([overlap, otherStart, sameDay].sort());
      expect(await deckIds(me, mine)).not.toContain(ended.id);
    });

    describe('ranking by what the viewer has in common', () => {
      const setProfile = (who: Session, body: object) => ctx.http().patch('/me').set(bearer(who.accessToken)).send(body).expect(200);
      // Owners with 0, 1 and 2 of the viewer's interests; the one with most in common starts last.
      const ranked = async () => {
        const me = await user('FEMALE', 'Viewer');
        await setProfile(me, { interests: ['TREKKING', 'FOOD'], smoking: 'NO' });
        const mine = await postTrip(me);
        const none = await user('MALE', 'None');
        const one = await user('MALE', 'One');
        const two = await user('MALE', 'Two');
        await setProfile(none, { interests: ['CAMPING'], instagram: 'none.handle' });
        await setProfile(one, { interests: ['FOOD', 'BEACHES'], instagram: 'one.handle' });
        await setProfile(two, { interests: ['FOOD', 'TREKKING'], instagram: 'two.handle', prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti' }] });
        const tripNone = await postTrip(none, { dateFrom: day(10) });
        const tripOne = await postTrip(one, { dateFrom: day(11) });
        const tripTwo = await postTrip(two, { dateFrom: day(12) });
        return { me, mine, tripNone, tripOne, tripTwo };
      };

      it('shows more in common first even when the trip starts later, with the count on each card', async () => {
        const { me, mine, tripNone, tripOne, tripTwo } = await ranked();

        const res = await deck(me, mine).expect(200);

        expect(res.body.items.map((item: { id: string; inCommon: number }) => [item.id, item.inCommon])).toEqual([[tripTwo, 2], [tripOne, 1], [tripNone, 0]]);
        expect(res.body.hasMore).toBe(false);
      });

      it('continues from the cursor card in the same order', async () => {
        const { me, mine, tripNone, tripOne, tripTwo } = await ranked();

        const afterFirst = await deck(me, mine, tripTwo).expect(200);
        const afterSecond = await deck(me, mine, tripOne).expect(200);

        expect(afterFirst.body.items.map((item: { id: string }) => item.id)).toEqual([tripOne, tripNone]);
        expect(afterSecond.body.items.map((item: { id: string }) => item.id)).toEqual([tripNone]);
        // A cursor that was swiped away since (it left the deck) still gives the right place.
        await swipe(me, mine, tripTwo, 'PASS').expect(201);
        expect((await deck(me, mine, tripTwo).expect(200)).body.items.map((item: { id: string }) => item.id)).toEqual([tripOne, tripNone]);
      });

      it('carries the new owner fields and "instagramLinked", but never the handle, in the deck and the undo card', async () => {
        const { me, mine, tripTwo } = await ranked();
        await swipe(me, mine, tripTwo, 'PASS').expect(201);

        const res = await deck(me, mine).expect(200);
        const undone = await api(me).post(`/trips/${mine}/swipes/undo`).expect(200);

        const twoInDeck = await deck(me, mine).expect(200);
        const card = twoInDeck.body.items.find((item: { id: string }) => item.id === tripTwo);
        expect(card.owner).toMatchObject({ interests: ['FOOD', 'TREKKING'], prompts: [{ promptId: 'DREAM_TRIP', answer: 'Spiti' }], instagramLinked: true });
        expect(undone.body.item).toMatchObject({ id: tripTwo, inCommon: 2, owner: { instagramLinked: true } });
        expect(JSON.stringify([res.body, twoInDeck.body, undone.body])).not.toMatch(/(none|one|two)\.handle/);
        expect(card.owner).not.toHaveProperty('instagram');
      });
    });

    it('hides banned, deleted, and blocked (either way) owners', async () => {
      const me = await user();
      const mine = await postTrip(me);
      const banned = await user('MALE', 'Banned');
      const deleted = await user('MALE', 'Deleted');
      const iBlocked = await user('MALE', 'IBlocked');
      const blockedMe = await user('MALE', 'BlockedMe');
      const fine = await user('MALE', 'Fine');
      for (const who of [banned, deleted, iBlocked, blockedMe, fine]) await postTrip(who);
      const fineTrip = (await ctx.prisma.trip.findFirstOrThrow({ where: { ownerId: fine.user.id } })).id;
      expect((await deckIds(me, mine)).length).toBe(5);

      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
      await ctx.prisma.user.update({ where: { id: deleted.user.id }, data: { deletedAt: new Date() } });
      await api(me).post('/blocks').send({ userId: iBlocked.user.id }).expect(204);
      await api(blockedMe).post('/blocks').send({ userId: me.user.id }).expect(204);

      expect(await deckIds(me, mine)).toEqual([fineTrip]);
    });

    it('applies the two-way gender rule, and "Other" sees and is seen only with ANY', async () => {
      const women = await user('FEMALE', 'Women');
      const men = await user('MALE', 'Men');
      const other = await user('OTHER', 'Other');
      const womenOnly = await postTrip(women, { lookingFor: 'WOMEN' });
      const menAny = await postTrip(men, { lookingFor: 'ANY' });
      const otherAny = await postTrip(other, { lookingFor: 'ANY' });
      const womanWantsWomen = await user('FEMALE', 'W2');
      const womanTrip = await postTrip(womanWantsWomen, { lookingFor: 'WOMEN' });

      // A man does not see the women-only trips; a woman who wants women sees only women (and they allow her).
      expect(await deckIds(men, menAny)).toEqual([otherAny]);
      expect(await deckIds(womanWantsWomen, womanTrip)).toEqual([womenOnly]);
      // "Other" is allowed only by ANY trips, and sees only owners its own ANY preference accepts.
      expect(await deckIds(other, otherAny)).toEqual([menAny].sort());
      expect(await deckIds(women, womenOnly)).toEqual([womanTrip]);
    });

    it('hides trips I liked or passed from this trip, but a pass from trip M still shows in the deck of my other trip M2', async () => {
      const me = await user();
      const m1 = await postTrip(me);
      const m2 = await postTrip(me);
      const other = await user('MALE', 'Other');
      const liked = await postTrip(other);
      const passed = await postTrip(other);
      const fresh = await postTrip(other);
      await swipe(me, m1, liked, 'LIKE').expect(201);
      await swipe(me, m1, passed, 'PASS').expect(201);

      expect(await deckIds(me, m1)).toEqual([fresh]);
      expect(await deckIds(me, m2)).toEqual([liked, passed, fresh].sort());
    });

    it('pages by keyset without a gap or a duplicate, even while swiped cards leave the deck, and answers 400 for an unknown cursor', async () => {
      const me = await user();
      const mine = await postTrip(me, { dateFrom: day(10), dateTo: day(40) });
      const other = await user('MALE', 'Other');
      // Cheap owners: each can hold 10 open trips, so spread 25 trips over 3 owners.
      const owners = [other, await user('MALE', 'O2'), await user('MALE', 'O3')];
      for (let i = 0; i < 25; i++) await postTrip(owners[i % 3], { dateFrom: day(10 + i), dateTo: day(40) });

      const first = (await deck(me, mine).expect(200)).body;
      expect(first.items).toHaveLength(20);
      expect(first.hasMore).toBe(true);
      for (const item of first.items.slice(0, 5)) await swipe(me, mine, item.id, 'PASS').expect(201);
      const lastHeld = first.items[19].id as string;
      const second = (await deck(me, mine, lastHeld).expect(200)).body;
      const seen = new Set<string>(first.items.map((i: { id: string }) => i.id));
      expect(second.items).toHaveLength(5);
      expect(second.hasMore).toBe(false);
      for (const item of second.items) expect(seen.has(item.id)).toBe(false);
      expect(first.items.concat(second.items).map((i: { id: string }) => i.id)).toEqual(
        (await ctx.prisma.trip.findMany({ where: { ownerId: { not: me.user.id } }, orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }] })).map((t) => t.id),
      );
      await deck(me, mine, '11111111-1111-4111-8111-111111111111').expect(400).expect((res) => expect(res.body.message).toBe('Unknown trip'));
      await deck(me, mine, 'not-a-uuid').expect(400);
    });

    it('returns exactly the contract keys: no phone, no like or swipe field', async () => {
      const me = await user();
      const mine = await postTrip(me);
      const other = await user('MALE', 'Meera');
      const theirs = await postTrip(other, { note: 'Window seat' });
      await swipe(other, theirs, mine, 'LIKE').expect(201);

      const body = (await deck(me, mine).expect(200)).body;
      expect(Object.keys(body).sort()).toEqual(['hasMore', 'items']);
      const item = body.items[0];
      expect(Object.keys(item).sort()).toEqual(['dateFlex', 'dateFrom', 'dateTo', 'destCity', 'distanceKm', 'group', 'id', 'inCommon', 'includeNearby', 'lookingFor', 'mode', 'note', 'owner', 'sameTrain', 'sourceCity']);
      expect(Object.keys(item.owner).sort()).toEqual([
        'age',
        'bio',
        'drinking',
        'gender',
        'homeCity',
        'id',
        'instagramLinked',
        'interests',
        'languages',
        'name',
        'photoUrl',
        'prompts',
        'rating',
        'sleepHabit',
        'smoking',
        'travelStyle',
        'verified',
      ]);
      expect(item).toMatchObject({ id: theirs, note: 'Window seat', group: null, owner: { name: 'Meera', verified: true } });
      expect(JSON.stringify(body)).not.toMatch(/phone|\+91|like|swipe/i);
    });
  });

  describe('POST /trips/:tripId/swipes', () => {
    it('a PASS returns matched false, and an unverified user can PASS but a LIKE is 403 and stores nothing', async () => {
      const { a, tripA, tripB } = await pair();
      await swipe(a, tripA, tripB, 'PASS').expect(201).expect({ matched: false });

      const unverified = await loginWithCompleteProfile(ctx, { gender: 'FEMALE', name: 'Uma' });
      const mine = await postTrip(unverified);
      const first = await postTrip(await user('MALE', 'Other'));
      const second = await postTrip(await user('MALE', 'Other2'));
      await swipe(unverified as Session, mine, first, 'PASS').expect(201);
      await swipe(unverified as Session, mine, second, 'LIKE').expect(403).expect((res) => expect(res.body.message).toBe('Verify your ID before liking'));
      expect(await ctx.prisma.swipe.count({ where: { tripId: mine } })).toBe(1);
    });

    it('a one-sided LIKE returns matched false and changes nothing for the other person', async () => {
      const { a, b, tripA, tripB } = await pair();
      await swipe(a, tripA, tripB).expect(201).expect({ matched: false });

      expect(await matchCount()).toBe(0);
      expect(await ctx.prisma.notification.count()).toBe(0);
      expect((await api(b).get('/requests').expect(200)).body).toEqual([]);
      expect((await api(b).get('/notifications').expect(200)).body).toEqual({ items: [], unreadCount: 0 });
      expect(await deckIds(b, tripB)).toEqual([tripA]); // B's deck still shows A, with no sign of the like
    });

    it('a mutual LIKE matches once: one ACCEPTED request, one MATCH notification each, and both can chat and share a phone', async () => {
      const { a, b, tripA, tripB } = await pair();
      await swipe(a, tripA, tripB).expect(201).expect({ matched: false });
      const res = await swipe(b, tripB, tripA).expect(201);
      expect(res.body).toEqual({ matched: true, requestId: expect.any(String) });

      const requests = await ctx.prisma.request.findMany();
      expect(requests).toHaveLength(1);
      // The person whose like completed the match is "from"; the trip is the one they liked.
      expect(requests[0]).toMatchObject({ id: res.body.requestId, status: 'ACCEPTED', fromUserId: b.user.id, toUserId: a.user.id, tripId: tripA });
      const notifications = await ctx.prisma.notification.findMany();
      expect(notifications.map((n) => [n.userId, n.type]).sort()).toEqual([[a.user.id, 'MATCH'], [b.user.id, 'MATCH']].sort());

      for (const who of [a, b]) {
        const list = (await api(who).get('/requests').expect(200)).body;
        expect(list).toHaveLength(1);
        expect(list[0]).toMatchObject({ id: res.body.requestId, status: 'ACCEPTED' });
        expect(list[0]).not.toHaveProperty('message');
      }
      await api(a).post(`/requests/${res.body.requestId}/messages`).send({ body: 'Hi' }).expect(201);
      await api(b).post(`/requests/${res.body.requestId}/share-phone`).send({ share: true }).expect(204);
      expect((await api(a).get(`/requests/${res.body.requestId}`).expect(200)).body.otherPhone).toBe(b.phone);
    });

    it('holds under the double-like race: 20 fresh pairs, each with exactly one match, one "matched: true" and two MATCH notifications', async () => {
      for (let round = 0; round < 20; round++) {
        const a = await user('FEMALE', `A${round}`);
        const b = await user('MALE', `B${round}`);
        // A distinct one-day window keeps the rounds out of each other's decks.
        const window = { dateFrom: day(20 + round), dateTo: day(20 + round) };
        const tripA = await postTrip(a, window);
        const tripB = await postTrip(b, window);

        const [one, two] = await Promise.all([swipe(a, tripA, tripB), swipe(b, tripB, tripA)]);

        expect([one.status, two.status]).toEqual([201, 201]);
        expect([one.body.matched, two.body.matched].filter(Boolean)).toHaveLength(1);
        const requests = await ctx.prisma.request.findMany({ where: { tripId: { in: [tripA, tripB] } } });
        expect(requests).toHaveLength(1);
        expect(await ctx.prisma.notification.count({ where: { userId: { in: [a.user.id, b.user.id] }, type: 'MATCH' } })).toBe(2);
      }
    }, 120_000);

    it('answers 409 for the same swipe twice, also as a parallel double tap (one 201, one 409)', async () => {
      const { a, tripA, tripB } = await pair();
      await swipe(a, tripA, tripB, 'PASS').expect(201);
      await swipe(a, tripA, tripB, 'LIKE').expect(409).expect((res) => expect(res.body.message).toBe('You already swiped this trip'));

      const c = await user('MALE', 'Chandan');
      const tripC = await postTrip(c);
      const taps = await Promise.all([swipe(a, tripA, tripC), swipe(a, tripA, tripC)]);
      expect(taps.map((t) => t.status).sort()).toEqual([201, 409]);
      expect(await ctx.prisma.swipe.count({ where: { tripId: tripA, targetTripId: tripC } })).toBe(1);
    });

    it('answers 404 for a target outside the deck: closed, ended, own, other route, gender rule, banned, deleted, blocked either way', async () => {
      const me = await user('FEMALE', 'Me');
      const mine = await postTrip(me);
      const own = await postTrip(me);
      const other = async (gender: Gender = 'MALE') => user(gender, 'Other');
      const targets: Record<string, string> = { own };
      const closedOwner = await other();
      targets.closed = await postTrip(closedOwner);
      await api(closedOwner).post(`/trips/${targets.closed}/close`).expect(204);
      targets.ended = (await ctx.prisma.trip.create({
        data: { ownerId: (await other()).user.id, ...route, dateFrom: new Date(`${day(-5)}T00:00:00Z`), dateTo: new Date(`${day(-2)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
      })).id;
      targets.route = await postTrip(await other(), elsewhere);
      targets.gender = await postTrip(await other('MALE'), { lookingFor: 'MEN' }); // does not allow me, a woman
      const banned = await other();
      targets.banned = await postTrip(banned);
      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
      const deleted = await other();
      targets.deleted = await postTrip(deleted);
      await ctx.prisma.user.update({ where: { id: deleted.user.id }, data: { deletedAt: new Date() } });
      const iBlocked = await other();
      targets.iBlocked = await postTrip(iBlocked);
      await api(me).post('/blocks').send({ userId: iBlocked.user.id }).expect(204);
      const blockedMe = await other();
      targets.blockedMe = await postTrip(blockedMe);
      await api(blockedMe).post('/blocks').send({ userId: me.user.id }).expect(204);

      for (const [name, id] of Object.entries(targets)) {
        const res = await swipe(me, mine, id, 'LIKE');
        expect([name, res.status, res.body.message]).toEqual([name, 404, 'Trip not found']);
        expect((await swipe(me, mine, id, 'PASS')).status).toBe(404);
      }
      expect(await ctx.prisma.swipe.count()).toBe(0);
      await swipe(me, '11111111-1111-4111-8111-111111111111', own).expect(404);
      await swipe(me, mine, 'not-a-uuid').expect(400);
      await api(me).post(`/trips/${mine}/swipes`).send({ targetTripId: own, action: 'MAYBE' }).expect(400);
    });

    it('re-checks at match time: a ban, block, closed trip or gender change on the other side turns the second like into 404 with no request', async () => {
      const reasons: [string, (b: Session, tripB: string, a: Session) => Promise<unknown>][] = [
        ['banned', (b) => ctx.prisma.user.update({ where: { id: b.user.id }, data: { bannedAt: new Date() } })],
        ['blocked', async (b, _t, a) => api(b).post('/blocks').send({ userId: a.user.id }).expect(204)],
        ['closed', (b, tripB) => api(b).post(`/trips/${tripB}/close`).expect(204)],
        // A's trip is women-only; B was a woman and becomes a man.
        ['gender', (b) => ctx.prisma.user.update({ where: { id: b.user.id }, data: { gender: 'MALE' } })],
      ];
      for (const [reason, change] of reasons) {
        const a = await user('FEMALE', 'Anita');
        const b = await user('FEMALE', 'Bala');
        const tripA = await postTrip(a, { lookingFor: 'WOMEN' });
        const tripB = await postTrip(b, { lookingFor: 'ANY' });
        await swipe(b, tripB, tripA).expect(201);
        await change(b, tripB, a);

        const res = await swipe(a, tripA, tripB);
        expect([reason, res.status]).toEqual([reason, 404]);
        expect(await matchCount()).toBe(0);
      }
    });

    it('matches after approval: the unverified owner cannot like, the other likes first (no match), and once approved the owner\'s like matches at once', async () => {
      const b = await loginWithCompleteProfile(ctx, { gender: 'MALE', name: 'Bala' });
      const a = await user('FEMALE', 'Anita');
      const tripA = await postTrip(a);
      const tripB = await postTrip(b as Session);
      await swipe(b as Session, tripB, tripA).expect(403);
      await swipe(a, tripA, tripB).expect(201).expect({ matched: false });
      expect(await matchCount()).toBe(0);

      await ctx.prisma.user.update({ where: { id: b.user.id }, data: { verificationStatus: 'APPROVED' } });
      const res = await swipe(b as Session, tripB, tripA).expect(201);
      expect(res.body.matched).toBe(true);
    });

    it('answers 429 on the 21st LIKE of the Indian day (also in parallel); a PASS does not count', async () => {
      const me = await user();
      const mine = await postTrip(me);
      const targets: string[] = [];
      for (let i = 0; i < 24; i++) {
        const owner = await ctx.prisma.user.create({ data: { phone: newPhone(), gender: 'MALE', verificationStatus: 'APPROVED' } });
        targets.push((await ctx.prisma.trip.create({ data: { ownerId: owner.id, ...route, dateFrom: new Date(`${day(10)}T00:00:00Z`), dateTo: new Date(`${day(12)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' } })).id);
      }
      await swipe(me, mine, targets[0], 'PASS').expect(201);
      for (const target of targets.slice(1, 19)) await swipe(me, mine, target, 'LIKE').expect(201); // 18 likes
      // Parallel: only two more likes fit under the limit of 20.
      const parallel = await Promise.all(targets.slice(19, 24).map((target) => swipe(me, mine, target, 'LIKE')));
      expect(parallel.map((r) => r.status).sort()).toEqual([201, 201, 429, 429, 429]);
      expect(parallel.find((r) => r.status === 429)?.body.message).toBe('You have liked too many trips today');
      expect(await ctx.prisma.swipe.count({ where: { action: 'LIKE' } })).toBe(20);
      await swipe(me, mine, targets[0], 'PASS').expect(409); // still there
    }, 120_000);
  });

  describe('POST /trips/:tripId/swipes/undo', () => {
    it('restores the last PASS (card returns in the deck and in the response), then the one before it, and answers 409 when none is left', async () => {
      const me = await user();
      const mine = await postTrip(me);
      const other = await user('MALE', 'Other');
      const first = await postTrip(other, { dateFrom: day(10) });
      const second = await postTrip(other, { dateFrom: day(11) });
      await swipe(me, mine, first, 'PASS').expect(201);
      await swipe(me, mine, second, 'PASS').expect(201);
      expect(await deckIds(me, mine)).toEqual([]);

      const undone = await api(me).post(`/trips/${mine}/swipes/undo`).expect(200);
      expect(undone.body.item).toMatchObject({ id: second, owner: { name: 'Other' } });
      expect(await deckIds(me, mine)).toEqual([second]);
      const again = await api(me).post(`/trips/${mine}/swipes/undo`).expect(200);
      expect(again.body.item.id).toBe(first);
      await api(me).post(`/trips/${mine}/swipes/undo`).expect(409).expect((res) => expect(res.body.message).toBe('Nothing to undo'));
    });

    it('never undoes a LIKE, answers item null when the card has left the deck, and 404 for another user\'s trip', async () => {
      const me = await user();
      const mine = await postTrip(me);
      const other = await user('MALE', 'Other');
      const liked = await postTrip(other);
      const gone = await postTrip(other);
      await swipe(me, mine, liked, 'LIKE').expect(201);
      await api(me).post(`/trips/${mine}/swipes/undo`).expect(409);
      expect(await ctx.prisma.swipe.count({ where: { tripId: mine, action: 'LIKE' } })).toBe(1);

      await swipe(me, mine, gone, 'PASS').expect(201);
      await api(other).post(`/trips/${gone}/close`).expect(204);
      await api(me).post(`/trips/${mine}/swipes/undo`).expect(200).expect({ item: null });
      expect(await ctx.prisma.swipe.count({ where: { tripId: mine, action: 'PASS' } })).toBe(0);

      await api(other).post(`/trips/${mine}/swipes/undo`).expect(404);
      await ctx.http().post(`/trips/${mine}/swipes/undo`).expect(401);
    });
  });

  describe('matches, deletion and block', () => {
    const matched = async () => {
      const { a, b, tripA, tripB } = await pair();
      await swipe(a, tripA, tripB).expect(201);
      const requestId = (await swipe(b, tripB, tripA).expect(201)).body.requestId as string;
      return { a, b, tripA, tripB, requestId };
    };

    it('either person can cancel, a second cancel is 409, and the cancelled chat is closed', async () => {
      for (const canceller of ['a', 'b'] as const) {
        const m = await matched();
        await api(m[canceller]).post(`/requests/${m.requestId}/cancel`).expect(204);
        await api(m[canceller]).post(`/requests/${m.requestId}/cancel`).expect(409);
        await api(m.a).post(`/requests/${m.requestId}/messages`).send({ body: 'hello' }).expect(403);
        expect((await api(m.b).get('/requests').expect(200)).body[0].status).toBe('CANCELLED');
      }
    });

    it('account deletion removes every swipe made by and on the user\'s trips and cancels their matches', async () => {
      const m = await matched();
      const c = await user('MALE', 'Chandan');
      const tripC = await postTrip(c);
      await swipe(c, tripC, m.tripA, 'PASS').expect(201);
      await swipe(m.a, m.tripA, tripC, 'LIKE').expect(201);
      expect(await ctx.prisma.swipe.count()).toBe(4);

      await ctx.http().delete('/me').set(bearer(m.a.accessToken)).expect(204);

      // Every swipe touches one of A's trips, as swiper or as target.
      expect(await ctx.prisma.swipe.count()).toBe(0);
      expect((await ctx.prisma.request.findUniqueOrThrow({ where: { id: m.requestId } })).status).toBe('CANCELLED');
    });

    it('a block cancels the match, and the pair leave each other\'s decks', async () => {
      const m = await matched();
      await api(m.a).post('/blocks').send({ userId: m.b.user.id }).expect(204);

      expect((await ctx.prisma.request.findUniqueOrThrow({ where: { id: m.requestId } })).status).toBe('CANCELLED');
      expect(await deckIds(m.a, m.tripA)).toEqual([]);
      expect(await deckIds(m.b, m.tripB)).toEqual([]);
    });

    it('the old entry points answer 404', async () => {
      const m = await matched();
      await api(m.a).post(`/trips/${m.tripB}/requests`).send({}).expect(404);
      await api(m.b).post(`/requests/${m.requestId}/accept`).expect(404);
      await api(m.b).post(`/requests/${m.requestId}/decline`).expect(404);
      await api(m.a).get('/trips/search').query({ ...route, dateFrom: day(10), dateTo: day(12), lookingFor: 'ANY' }).expect(404);
    });
  });
});
