import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginWithCompleteProfile, resetDb, submitIdForReview, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginWithCompleteProfile>>;

describe('trips (e2e)', () => {
  let ctx: TestContext;
  let cities: { jaipur: number; manali: number; delhi: number; goa: number };
  const today = todayIST();
  const day = (offset: number) => addDays(today, offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    const make = (name: string, state: string) => ctx.prisma.city.create({ data: { name, state } }).then((c) => c.id);
    cities = {
      jaipur: await make('Jaipur', 'Rajasthan'),
      manali: await make('Manali', 'Himachal Pradesh'),
      delhi: await make('Delhi', 'Delhi'),
      goa: await make('Goa (Panaji)', 'Goa'),
    };
  });
  afterAll(() => ctx.app.close());

  const trip = (overrides = {}) => ({
    sourceCityId: cities.jaipur,
    destCityId: cities.manali,
    dateFrom: day(10),
    dateTo: day(15),
    mode: 'BUS',
    lookingFor: 'ANY',
    ...overrides,
  });
  const post = (session: { accessToken: string }, body: object) => ctx.http().post('/trips').set(bearer(session.accessToken)).send(body);
  const search = (session: { accessToken: string }, query: Record<string, string | number>) =>
    ctx.http().get('/trips/search').set(bearer(session.accessToken)).query(query);

  describe('POST /trips', () => {
    it('answers 201 with the trip, and an unverified user may post', async () => {
      const user = await loginWithCompleteProfile(ctx);

      const res = await post(user, trip({ note: 'Prefer the 6am bus', mode: 'TRAIN', lookingFor: 'WOMEN' })).expect(201);

      expect(res.body).toEqual({
        id: expect.any(String),
        sourceCity: { id: cities.jaipur, name: 'Jaipur', state: 'Rajasthan' },
        destCity: { id: cities.manali, name: 'Manali', state: 'Himachal Pradesh' },
        dateFrom: day(10),
        dateTo: day(15),
        mode: 'TRAIN',
        lookingFor: 'WOMEN',
        note: 'Prefer the 6am bus',
        status: 'OPEN',
        createdAt: expect.any(String),
      });
      const me = await ctx.http().get('/me').set(bearer(user.accessToken)).expect(200);
      expect(me.body.verificationStatus).toBe('NONE');
    });

    it('requires login and a complete profile (403, even if the ID was submitted)', async () => {
      await ctx.http().post('/trips').send(trip()).expect(401);
      const incomplete = await login(ctx);
      await post(incomplete, trip()).expect(403);
    });

    it.each([
      ['same city', () => ({ destCityId: cities.jaipur })],
      ['unknown city', () => ({ destCityId: 999999 })],
      ['start in the past', () => ({ dateFrom: day(-1), dateTo: day(2) })],
      ['end before start', () => ({ dateFrom: day(10), dateTo: day(9) })],
      ['span over 30 days', () => ({ dateFrom: day(10), dateTo: day(41) })],
      ['start more than 365 days ahead', () => ({ dateFrom: day(366), dateTo: day(366) })],
      ['note over 500 characters', () => ({ note: 'n'.repeat(501) })],
      ['unknown mode', () => ({ mode: 'TAXI' })],
      ['unknown lookingFor', () => ({ lookingFor: 'EVERYONE' })],
      ['date not ISO', () => ({ dateFrom: '10/01/2027' })],
      ['status sent by client', () => ({ status: 'CLOSED' })],
    ])('answers 400 for %s', async (_label, override) => {
      const user = await loginWithCompleteProfile(ctx);
      await post(user, trip(override())).expect(400);
    });

    it('accepts the edges: starting today, a 30-day span, starting 365 days ahead', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await post(user, trip({ dateFrom: day(0), dateTo: day(0) })).expect(201);
      await post(user, trip({ dateFrom: day(10), dateTo: day(40) })).expect(201);
      await post(user, trip({ dateFrom: day(365), dateTo: day(365) })).expect(201);
    });

    it('allows 10 open trips and answers 409 for the 11th; closing one frees a slot; ended trips do not count', async () => {
      const user = await loginWithCompleteProfile(ctx);
      await ctx.prisma.trip.createMany({
        data: Array.from({ length: 3 }, () => ({
          ownerId: user.user.id,
          sourceCityId: cities.jaipur,
          destCityId: cities.manali,
          dateFrom: new Date(`${day(-20)}T00:00:00Z`),
          dateTo: new Date(`${day(-15)}T00:00:00Z`),
          mode: 'BUS' as const,
          lookingFor: 'ANY' as const,
        })),
      });
      const created: string[] = [];
      for (let i = 0; i < 10; i++) created.push((await post(user, trip()).expect(201)).body.id);

      await post(user, trip()).expect(409);

      await ctx.http().post(`/trips/${created[0]}/close`).set(bearer(user.accessToken)).expect(204);
      await post(user, trip()).expect(201);
    });

    it('holds the 10-trip limit under parallel posts', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const responses = await Promise.all(Array.from({ length: 14 }, () => post(user, trip())));
      expect(responses.filter((r) => r.status === 201)).toHaveLength(10);
      expect(responses.filter((r) => r.status === 409)).toHaveLength(4);
    });
  });

  describe('GET /trips/mine and POST /trips/:id/close', () => {
    it('lists own trips newest first, including closed ones, and nobody else\'s', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const other = await loginWithCompleteProfile(ctx);
      const first = (await post(user, trip({ note: 'first' })).expect(201)).body;
      const second = (await post(user, trip({ note: 'second' })).expect(201)).body;
      await post(other, trip({ note: 'not mine' })).expect(201);
      await ctx.http().post(`/trips/${first.id}/close`).set(bearer(user.accessToken)).expect(204);

      const res = await ctx.http().get('/trips/mine').set(bearer(user.accessToken)).expect(200);

      expect(res.body.map((t: { note: string }) => t.note)).toEqual(['second', 'first']);
      expect(res.body.map((t: { status: string }) => t.status)).toEqual(['OPEN', 'CLOSED']);
      expect(res.body[0].id).toBe(second.id);
      await ctx.http().get('/trips/mine').expect(401);
    });

    it('only the owner can close: others and unknown ids get 404, closing twice is fine', async () => {
      const owner = await loginWithCompleteProfile(ctx);
      const stranger = await loginWithCompleteProfile(ctx);
      const created = (await post(owner, trip()).expect(201)).body;

      await ctx.http().post(`/trips/${created.id}/close`).set(bearer(stranger.accessToken)).expect(404);
      await ctx.http().post('/trips/does-not-exist/close').set(bearer(owner.accessToken)).expect(404);
      expect((await ctx.prisma.trip.findUniqueOrThrow({ where: { id: created.id } })).status).toBe('OPEN');

      await ctx.http().post(`/trips/${created.id}/close`).set(bearer(owner.accessToken)).expect(204);
      await ctx.http().post(`/trips/${created.id}/close`).set(bearer(owner.accessToken)).expect(204);
      await ctx.http().post(`/trips/${created.id}/close`).expect(401);
    });
  });

  describe('GET /trips/search', () => {
    // One owner per (gender, lookingFor) on Jaipur -> Manali, all overlapping the searched dates.
    const owners: Record<string, Session> = {};
    const searchers: Record<'FEMALE' | 'MALE' | 'OTHER', Session> = {} as never;
    const searchQuery = (lookingFor: string) => ({
      sourceCityId: cities.jaipur,
      destCityId: cities.manali,
      dateFrom: day(12),
      dateTo: day(14),
      lookingFor,
    });
    const namesFor = async (searcher: Session, lookingFor: string) =>
      ((await search(searcher, searchQuery(lookingFor)).expect(200)).body.items as { owner: { name: string } }[])
        .map((i) => i.owner.name)
        .sort();

    beforeAll(async () => {
      await resetDb(ctx.prisma);
      cities = {
        jaipur: (await ctx.prisma.city.create({ data: { name: 'Jaipur', state: 'Rajasthan' } })).id,
        manali: (await ctx.prisma.city.create({ data: { name: 'Manali', state: 'Himachal Pradesh' } })).id,
        delhi: (await ctx.prisma.city.create({ data: { name: 'Delhi', state: 'Delhi' } })).id,
        goa: (await ctx.prisma.city.create({ data: { name: 'Goa (Panaji)', state: 'Goa' } })).id,
      };
      const specs: [string, 'MALE' | 'FEMALE' | 'OTHER', string][] = [
        ['F-ANY', 'FEMALE', 'ANY'],
        ['F-WOMEN', 'FEMALE', 'WOMEN'],
        ['M-ANY', 'MALE', 'ANY'],
        ['M-MEN', 'MALE', 'MEN'],
        ['O-ANY', 'OTHER', 'ANY'],
      ];
      for (const [name, gender, lookingFor] of specs) {
        owners[name] = await loginWithCompleteProfile(ctx, { name, gender });
        await post(owners[name], trip({ lookingFor })).expect(201);
      }
      for (const gender of ['FEMALE', 'MALE', 'OTHER'] as const) {
        searchers[gender] = await loginWithCompleteProfile(ctx, { name: `Searcher ${gender}`, gender });
      }
    });

    it('applies the two-way gender filter for a woman', async () => {
      expect(await namesFor(searchers.FEMALE, 'ANY')).toEqual(['F-ANY', 'F-WOMEN', 'M-ANY', 'O-ANY']);
      expect(await namesFor(searchers.FEMALE, 'WOMEN')).toEqual(['F-ANY', 'F-WOMEN']);
      expect(await namesFor(searchers.FEMALE, 'MEN')).toEqual(['M-ANY']);
    });

    it('applies the two-way gender filter for a man', async () => {
      expect(await namesFor(searchers.MALE, 'ANY')).toEqual(['F-ANY', 'M-ANY', 'M-MEN', 'O-ANY']);
      expect(await namesFor(searchers.MALE, 'MEN')).toEqual(['M-ANY', 'M-MEN']);
      expect(await namesFor(searchers.MALE, 'WOMEN')).toEqual(['F-ANY']);
    });

    it('"Other" matches only "Any" on both sides', async () => {
      expect(await namesFor(searchers.OTHER, 'ANY')).toEqual(['F-ANY', 'M-ANY', 'O-ANY']);
      expect(await namesFor(searchers.OTHER, 'WOMEN')).toEqual(['F-ANY']);
      expect(await namesFor(searchers.OTHER, 'MEN')).toEqual(['M-ANY']);
    });

    it('defaults lookingFor to ANY and returns the agreed item shape without any phone number', async () => {
      const withoutPreference: Record<string, string | number> = searchQuery('ANY');
      delete withoutPreference.lookingFor;
      const res = await search(searchers.FEMALE, withoutPreference).expect(200);

      expect(res.body).toMatchObject({ page: 1, hasMore: false });
      const item = res.body.items.find((i: { owner: { name: string } }) => i.owner.name === 'F-ANY');
      expect(item).toEqual({
        id: expect.any(String),
        sourceCity: { id: cities.jaipur, name: 'Jaipur', state: 'Rajasthan' },
        destCity: { id: cities.manali, name: 'Manali', state: 'Himachal Pradesh' },
        dateFrom: day(10),
        dateTo: day(15),
        mode: 'BUS',
        lookingFor: 'ANY',
        note: null,
        owner: {
          id: owners['F-ANY'].user.id,
          name: 'F-ANY',
          age: expect.any(Number),
          gender: 'FEMALE',
          homeCity: { id: cities.jaipur, name: 'Jaipur', state: 'Rajasthan' },
          languages: ['English'],
          photoUrl: expect.stringContaining(owners['F-ANY'].photoKey),
          verified: false,
        },
      });
      const body = JSON.stringify(res.body);
      for (const o of Object.values(owners)) expect(body).not.toContain(o.phone);
      expect(body).not.toMatch(/phone|\+91/);
    });

    it('flags verified owners and shows unverified ones too', async () => {
      await submitIdForReview(ctx, owners['F-ANY']);
      await ctx.prisma.user.update({ where: { id: owners['F-ANY'].user.id }, data: { verificationStatus: 'APPROVED' } });

      const items = (await search(searchers.FEMALE, searchQuery('ANY')).expect(200)).body.items;
      const verified = Object.fromEntries(items.map((i: { owner: { name: string; verified: boolean } }) => [i.owner.name, i.owner.verified]));
      expect(verified).toMatchObject({ 'F-ANY': true, 'F-WOMEN': false });
    });

    it('never shows the searcher their own trip', async () => {
      await post(searchers.FEMALE, trip({ lookingFor: 'ANY' })).expect(201);
      expect(await namesFor(searchers.FEMALE, 'ANY')).not.toContain('Searcher FEMALE');
      expect(await namesFor(searchers.MALE, 'ANY')).toContain('Searcher FEMALE');
    });

    it('hides closed trips, ended trips and trips of banned owners', async () => {
      const closer = await loginWithCompleteProfile(ctx, { name: 'Closer', gender: 'FEMALE' });
      const closed = (await post(closer, trip()).expect(201)).body;
      const banned = await loginWithCompleteProfile(ctx, { name: 'Banned Owner', gender: 'FEMALE' });
      await post(banned, trip()).expect(201);
      const ended = await loginWithCompleteProfile(ctx, { name: 'Ended Owner', gender: 'FEMALE' });
      await ctx.prisma.trip.create({
        data: {
          ownerId: ended.user.id,
          sourceCityId: cities.jaipur,
          destCityId: cities.manali,
          dateFrom: new Date(`${day(-5)}T00:00:00Z`),
          dateTo: new Date(`${day(-1)}T00:00:00Z`),
          mode: 'BUS',
          lookingFor: 'ANY',
        },
      });
      expect(await namesFor(searchers.MALE, 'ANY')).toEqual(expect.arrayContaining(['Closer', 'Banned Owner']));

      await ctx.http().post(`/trips/${closed.id}/close`).set(bearer(closer.accessToken)).expect(204);
      await ctx.prisma.user.update({ where: { id: banned.user.id }, data: { bannedAt: new Date() } });

      const names = await namesFor(searchers.MALE, 'ANY');
      expect(names).not.toContain('Closer');
      expect(names).not.toContain('Banned Owner');
      expect(names).not.toContain('Ended Owner');
      // ... and an ended trip stays hidden even if the search window covers its dates.
      const past = await search(searchers.MALE, { ...searchQuery('ANY'), dateFrom: day(-10), dateTo: day(-1) }).expect(200);
      expect(past.body.items).toEqual([]);
    });

    it('filters by city pair', async () => {
      const goaTrip = await loginWithCompleteProfile(ctx, { name: 'Goa Owner' });
      await post(goaTrip, trip({ sourceCityId: cities.delhi, destCityId: cities.goa })).expect(201);

      expect(await namesFor(searchers.MALE, 'ANY')).not.toContain('Goa Owner');
      const res = await search(searchers.MALE, { ...searchQuery('ANY'), sourceCityId: cities.delhi, destCityId: cities.goa }).expect(200);
      expect(res.body.items.map((i: { owner: { name: string } }) => i.owner.name)).toEqual(['Goa Owner']);
      const reversed = await search(searchers.MALE, { ...searchQuery('ANY'), sourceCityId: cities.goa, destCityId: cities.delhi }).expect(200);
      expect(reversed.body.items).toEqual([]);
    });

    it('matches overlapping date ranges, edges included', async () => {
      const owner = await loginWithCompleteProfile(ctx, { name: 'Edge Owner', gender: 'FEMALE' });
      await post(owner, trip({ sourceCityId: cities.delhi, destCityId: cities.manali, dateFrom: day(20), dateTo: day(25) })).expect(201);
      const q = (from: number, to: number) => ({ sourceCityId: cities.delhi, destCityId: cities.manali, dateFrom: day(from), dateTo: day(to), lookingFor: 'ANY' });
      const count = async (from: number, to: number) => (await search(searchers.MALE, q(from, to)).expect(200)).body.items.length;

      expect(await count(15, 20)).toBe(1); // search ends on the trip's first day
      expect(await count(25, 30)).toBe(1); // search starts on the trip's last day
      expect(await count(22, 23)).toBe(1); // inside
      expect(await count(10, 30)).toBe(1); // around
      expect(await count(15, 19)).toBe(0); // day before
      expect(await count(26, 30)).toBe(0); // day after
    });

    it('pages 20 at a time ordered by start date, with hasMore', async () => {
      const owner = await loginWithCompleteProfile(ctx, { name: 'Many Trips', gender: 'MALE' });
      await ctx.prisma.trip.createMany({
        data: Array.from({ length: 25 }, (_, i) => ({
          ownerId: owner.user.id,
          sourceCityId: cities.goa,
          destCityId: cities.manali,
          dateFrom: new Date(`${day(30 + (24 - i))}T00:00:00Z`), // inserted newest-first on purpose
          dateTo: new Date(`${day(40 + (24 - i))}T00:00:00Z`),
          mode: 'CAR' as const,
          lookingFor: 'ANY' as const,
        })),
      });
      const q = (page?: number) => ({ sourceCityId: cities.goa, destCityId: cities.manali, dateFrom: day(30), dateTo: day(80), ...(page ? { page } : {}) });

      const first = (await search(searchers.FEMALE, q()).expect(200)).body;
      const second = (await search(searchers.FEMALE, q(2)).expect(200)).body;
      const third = (await search(searchers.FEMALE, q(3)).expect(200)).body;

      expect(first).toMatchObject({ page: 1, hasMore: true });
      expect(first.items).toHaveLength(20);
      expect(second).toMatchObject({ page: 2, hasMore: false });
      expect(second.items).toHaveLength(5);
      expect(third).toMatchObject({ page: 3, hasMore: false, items: [] });
      const starts = [...first.items, ...second.items].map((i: { dateFrom: string }) => i.dateFrom);
      expect(starts).toEqual([...starts].sort());
      expect(new Set(starts).size).toBe(25);
    });

    it('answers 403 without a complete profile, 401 without login, 400 for bad query', async () => {
      const incomplete = await login(ctx);
      await search(incomplete, searchQuery('ANY')).expect(403);
      await ctx.http().get('/trips/search').query(searchQuery('ANY')).expect(401);

      const q = searchQuery('ANY');
      await search(searchers.MALE, { ...q, sourceCityId: 'abc' }).expect(400);
      await search(searchers.MALE, { ...q, dateFrom: 'soon' }).expect(400);
      await search(searchers.MALE, { ...q, lookingFor: 'ALL' }).expect(400);
      await search(searchers.MALE, { ...q, page: 0 }).expect(400);
      await search(searchers.MALE, { ...q, page: 1001 }).expect(400);
      await search(searchers.MALE, { ...q, dateFrom: day(20), dateTo: day(10) }).expect(400);
      const missingDate: Record<string, string | number> = { ...q };
      delete missingDate.dateTo;
      await search(searchers.MALE, missingDate).expect(400);
    });
  });
});
