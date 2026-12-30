import { addDays, todayIST } from '../src/trips/dates';
import { ageOn } from '../src/users/age';
import { bearer, createTestApp, loginVerified, loginWithCompleteProfile, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Gender = 'MALE' | 'FEMALE' | 'OTHER';
type LookingFor = 'ANY' | 'WOMEN' | 'MEN';

describe('browse without a trip (e2e)', () => {
  let ctx: TestContext;
  let manali: number;
  let jaipur: number;
  let goa: number;
  const day = (offset: number) => addDays(todayIST(), offset);
  const date = (offset: number) => new Date(`${day(offset)}T00:00:00Z`);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    // Trip creation announces in the background; let it finish so TRUNCATE does not deadlock with it.
    await ctx.settle();
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    jaipur = await make('Jaipur');
    manali = await make('Manali');
    goa = await make('Goa');
  });

  const user = (gender: Gender = 'FEMALE', name = 'Asha Rao') => loginVerified(ctx, { gender, name });
  // Trips are written straight to the database: the create endpoint caps a user at 10 open trips, and these tests need dozens.
  const makeTrip = (owner: Session, overrides: Record<string, unknown> = {}) =>
    ctx.prisma.trip
      .create({
        data: { ownerId: owner.user.id, sourceCityId: jaipur, destCityId: manali, dateFrom: date(10), dateTo: date(12), mode: 'BUS', lookingFor: 'ANY', ...overrides },
      })
      .then((trip) => trip.id);
  const browse = (who: Session, query: Record<string, unknown> = { destCityId: manali }) =>
    ctx.http().get('/trips/browse').set(bearer(who.accessToken)).query(query);
  const browsePublic = (query: Record<string, unknown> = { destCityId: manali }) => ctx.http().get('/trips/browse/public').query(query);
  const ids = (body: { items: { id: string }[] }) => body.items.map((item) => item.id).sort();

  describe('GET /trips/browse/public', () => {
    it('needs no login, shows an open Any trip, and hides Women-only, Men-only, group, closed, ended, banned and deleted ones', async () => {
      const owner = await user('FEMALE', 'Priya Nair');
      await makeTrip(owner);
      await makeTrip(owner, { lookingFor: 'WOMEN' });
      await makeTrip(owner, { lookingFor: 'MEN' });
      await makeTrip(owner, { isGroup: true });
      await makeTrip(owner, { status: 'CLOSED' });
      await makeTrip(owner, { dateFrom: date(-5), dateTo: date(-2) });
      const banned = await user('MALE', 'Banned Bob');
      await makeTrip(banned);
      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
      const deleted = await user('MALE', 'Deleted Dev');
      await makeTrip(deleted);
      await ctx.prisma.user.update({ where: { id: deleted.user.id }, data: { deletedAt: new Date() } });

      const res = await browsePublic().expect(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].owner.firstName).toBe('Priya');
      expect(res.body.hasMore).toBe(false);
    });

    it('answers with exactly the limited card and no id, photo, bio, note or date of birth', async () => {
      const owner = await user('FEMALE', 'Priya Nair');
      await makeTrip(owner, { note: 'secret note', dateFlex: 'ANYTIME' });
      await ctx.prisma.user.update({ where: { id: owner.user.id }, data: { bio: 'secret bio' } });

      const res = await browsePublic().expect(200);
      expect(Object.keys(res.body).sort()).toEqual(['hasMore', 'items']);
      const [card] = res.body.items;
      expect(Object.keys(card).sort()).toEqual(['dateFlex', 'dateFrom', 'dateTo', 'destCity', 'mode', 'owner']);
      expect(Object.keys(card.owner).sort()).toEqual(['age', 'firstName']);
      expect(Object.keys(card.destCity).sort()).toEqual(['name', 'state']);
      expect(card).toMatchObject({ destCity: { name: 'Manali', state: 'X' }, dateFrom: day(10), dateTo: day(12), dateFlex: 'ANYTIME', mode: 'BUS', owner: { firstName: 'Priya', age: ageOn(new Date('1995-04-10T00:00:00Z')) } });
      const text = JSON.stringify(res.body);
      for (const secret of [owner.user.id, owner.photoKey, 'secret note', 'secret bio', 'Nair', '1995-04-10']) expect(text).not.toContain(secret);
    });

    it('is cacheable for a minute', async () => {
      await browsePublic().expect(200).expect('Cache-Control', 'public, max-age=60');
    });

    it('filters by date overlap when dates are given, and shows every upcoming trip without dates', async () => {
      const owner = await user();
      await makeTrip(owner, { dateFrom: date(10), dateTo: date(12) });
      await makeTrip(owner, { dateFrom: date(40), dateTo: date(42) });
      await makeTrip(owner, { destCityId: goa });

      expect((await browsePublic().expect(200)).body.items).toHaveLength(2);
      const overlap = await browsePublic({ destCityId: manali, dateFrom: day(12), dateTo: day(20) }).expect(200);
      expect(overlap.body.items.map((i: { dateFrom: string }) => i.dateFrom)).toEqual([day(10)]);
      expect((await browsePublic({ destCityId: manali, dateFrom: day(20), dateTo: day(30) }).expect(200)).body.items).toHaveLength(0);
    });

    it('answers 400 for no city, one date only, reversed dates, a bad city and extra fields', async () => {
      await browsePublic({}).expect(400);
      await browsePublic({ destCityId: manali, dateFrom: day(10) }).expect(400);
      await browsePublic({ destCityId: manali, dateTo: day(10) }).expect(400);
      await browsePublic({ destCityId: manali, dateFrom: day(12), dateTo: day(10) }).expect(400);
      await browsePublic({ destCityId: 'abc' }).expect(400);
      await browsePublic({ destCityId: manali, after: '11111111-1111-4111-8111-111111111111' }).expect(400);
    });

    it('returns at most 20 cards and says there are more', async () => {
      const owner = await user();
      for (let i = 0; i < 21; i++) await makeTrip(owner, { dateFrom: date(10 + i), dateTo: date(10 + i) });
      const res = await browsePublic().expect(200);
      expect(res.body.items).toHaveLength(20);
      expect(res.body.hasMore).toBe(true);
    });
  });

  describe('GET /trips/browse', () => {
    it('answers 401 without login and 403 with an incomplete profile', async () => {
      await ctx.http().get('/trips/browse').query({ destCityId: manali }).expect(401);
      const incomplete = await loginWithCompleteProfile(ctx);
      await ctx.prisma.user.update({ where: { id: incomplete.user.id }, data: { languages: [] } });
      await browse(incomplete).expect(403).expect((res) => expect(res.body.message).toBe('Complete your profile first'));
    });

    it('answers 400 for no city, one date only, reversed dates and an unknown after', async () => {
      const me = await user();
      await browse(me, {}).expect(400);
      await browse(me, { destCityId: manali, dateFrom: day(10) }).expect(400);
      await browse(me, { destCityId: manali, dateFrom: day(12), dateTo: day(10) }).expect(400);
      await browse(me, { destCityId: manali, after: '11111111-1111-4111-8111-111111111111' }).expect(400);
    });

    it.each<[Gender, LookingFor[]]>([
      ['FEMALE', ['ANY', 'WOMEN']],
      ['MALE', ['ANY', 'MEN']],
      ['OTHER', ['ANY']],
    ])('shows a %s viewer only the trips that accept them', async (gender, accepted) => {
      const owner = await user('FEMALE', 'Priya');
      const trips = { ANY: await makeTrip(owner), WOMEN: await makeTrip(owner, { lookingFor: 'WOMEN' }), MEN: await makeTrip(owner, { lookingFor: 'MEN' }) };
      const me = await user(gender);
      const res = await browse(me).expect(200);
      expect(ids(res.body)).toEqual(accepted.map((lookingFor) => trips[lookingFor]).sort());
    });

    it('returns the full deck card, group trips included, with no distance', async () => {
      const owner = await user('FEMALE', 'Priya Nair');
      const solo = await makeTrip(owner);
      const group = await makeTrip(owner, { isGroup: true });
      await ctx.prisma.tripMember.create({ data: { tripId: group, userId: owner.user.id, status: 'MEMBER' } });
      const res = await browse(await user('MALE')).expect(200);
      expect(ids(res.body)).toEqual([solo, group].sort());
      const card = res.body.items.find((item: { id: string }) => item.id === solo);
      expect(card).toMatchObject({ id: solo, destCity: { name: 'Manali' }, distanceKm: null, inCommon: 0, owner: { id: owner.user.id, name: 'Priya Nair' } });
      expect(card.owner).toHaveProperty('photoUrl');
      expect(res.body.items.find((item: { id: string }) => item.id === group).group).not.toBeNull();
    });

    it('leaves out my own trips, blocks in both directions, and banned and deleted owners', async () => {
      const me = await user('FEMALE', 'Me');
      await makeTrip(me);
      const visible = await makeTrip(await user('MALE', 'Visible'));
      const blockedByMe = await user('MALE', 'Blocked');
      await makeTrip(blockedByMe);
      const blocker = await user('MALE', 'Blocker');
      await makeTrip(blocker);
      await ctx.prisma.block.createMany({
        data: [
          { blockerId: me.user.id, blockedId: blockedByMe.user.id },
          { blockerId: blocker.user.id, blockedId: me.user.id },
        ],
      });
      const banned = await user('MALE', 'Banned');
      await makeTrip(banned);
      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });
      const deleted = await user('MALE', 'Deleted');
      await makeTrip(deleted);
      await ctx.prisma.user.update({ where: { id: deleted.user.id }, data: { deletedAt: new Date() } });

      expect(ids((await browse(me).expect(200)).body)).toEqual([visible]);
    });

    it('filters by dates when given, and shows every upcoming trip of the city without them', async () => {
      const owner = await user('MALE');
      const early = await makeTrip(owner, { dateFrom: date(10), dateTo: date(12) });
      const late = await makeTrip(owner, { dateFrom: date(40), dateTo: date(42) });
      await makeTrip(owner, { destCityId: goa });
      await makeTrip(owner, { dateFrom: date(-5), dateTo: date(-2) });
      const me = await user('FEMALE');
      expect(ids((await browse(me).expect(200)).body)).toEqual([early, late].sort());
      expect(ids((await browse(me, { destCityId: manali, dateFrom: day(11), dateTo: day(20) }).expect(200)).body)).toEqual([early]);
    });

    it('pages 25 trips in date order with no duplicates', async () => {
      const owner = await user('MALE');
      const all: string[] = [];
      for (let i = 0; i < 25; i++) all.push(await makeTrip(owner, { dateFrom: date(10 + (i % 5)), dateTo: date(20) }));
      const me = await user('FEMALE');
      const first = (await browse(me).expect(200)).body;
      expect(first.items).toHaveLength(20);
      expect(first.hasMore).toBe(true);
      const second = (await browse(me, { destCityId: manali, after: first.items[19].id }).expect(200)).body;
      expect(second.items).toHaveLength(5);
      expect(second.hasMore).toBe(false);
      const paged = [...first.items, ...second.items].map((item: { id: string }) => item.id);
      expect(new Set(paged).size).toBe(25);
      expect(paged.sort()).toEqual(all.sort());
      const dates = [...first.items, ...second.items].map((item: { dateFrom: string }) => item.dateFrom);
      expect(dates).toEqual([...dates].sort());
    });
  });

  // Browse adds no like rules: the like still goes through the swipe endpoint (BR-5, BR-8, BR-9). These pass before and after the browse routes exist.
  describe('liking after browsing (existing rules, unchanged)', () => {
    const post = (who: Session, body: Record<string, unknown>) =>
      ctx.http().post('/trips').set(bearer(who.accessToken)).send({ sourceCityId: jaipur, destCityId: manali, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', ...body });
    const like = (who: Session, tripId: string, targetTripId: string) =>
      ctx.http().post(`/trips/${tripId}/swipes`).set(bearer(who.accessToken)).send({ targetTripId, action: 'LIKE' });

    it('lets a verified user post a trip and like the trip they saw: 201', async () => {
      const target = await makeTrip(await user('MALE', 'Bala'));
      const me = await user('FEMALE');
      const mine = (await post(me, {}).expect(201)).body.id;
      await like(me, mine, target).expect(201);
    });

    it('refuses the like of an unverified user with 403, while the trip is still posted', async () => {
      const target = await makeTrip(await user('MALE', 'Bala'));
      const me = await loginWithCompleteProfile(ctx, { gender: 'FEMALE' });
      const mine = (await post(me as Session, {}).expect(201)).body.id;
      await like(me as Session, mine, target).expect(403);
    });

    it('answers 404 when the liker\'s own trip is Men-only and the owner is a woman', async () => {
      const target = await makeTrip(await user('FEMALE', 'Priya'));
      const me = await user('FEMALE');
      const mine = (await post(me, { lookingFor: 'MEN' }).expect(201)).body.id;
      await like(me, mine, target).expect(404);
    });
  });
});
