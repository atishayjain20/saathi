import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginWithCompleteProfile, resetDb, TestContext } from './helpers';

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
  const deck = (session: { accessToken: string }, tripId: string) => ctx.http().get(`/trips/${tripId}/deck`).set(bearer(session.accessToken));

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
        dateFlex: 'FIXED',
        includeNearby: true,
        mode: 'TRAIN',
        lookingFor: 'WOMEN',
        note: 'Prefer the 6am bus',
        status: 'OPEN',
        group: null,
        train: null,
        sharing: false,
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

  describe('GET /trips/:id/deck: the two-way gender rule against the database', () => {
    // One owner per (gender, lookingFor) on Jaipur -> Manali, all overlapping the viewer's trip.
    const owners: Record<string, Session> = {};
    const searchers: Record<'FEMALE' | 'MALE' | 'OTHER', Session> = {} as never;
    // The viewer posts a trip with the given preference, reads its deck, then closes it again.
    const namesFor = async (searcher: Session, lookingFor: string) => {
      const mine = (await post(searcher, trip({ lookingFor })).expect(201)).body.id;
      const names = ((await deck(searcher, mine).expect(200)).body.items as { owner: { name: string } }[]).map((i) => i.owner.name).sort();
      await ctx.http().post(`/trips/${mine}/close`).set(bearer(searcher.accessToken)).expect(204);
      return names;
    };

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
  });

  describe('flexible dates', () => {
    let rishikesh: number;
    let deckCity: number; // only the deck test posts here, so its deck holds just its own trips
    // The first Monday on or after day(20): a Monday-to-Friday range from here has no weekend in it.
    const monday = (() => {
      let offset = 20;
      while (new Date(`${day(offset)}T00:00:00Z`).getUTCDay() !== 1) offset++;
      return offset;
    })();
    const route = () => ({ sourceCityId: cities.jaipur, destCityId: rishikesh });

    beforeAll(async () => {
      rishikesh = (await ctx.prisma.city.create({ data: { name: 'Rishikesh', state: 'Uttarakhand' } })).id;
      deckCity = (await ctx.prisma.city.create({ data: { name: 'Tehri', state: 'Uttarakhand' } })).id;
    });

    it('creates a WEEKENDS trip and an ANYTIME trip with a 92-day window, and /trips/mine returns dateFlex', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const weekends = await post(user, trip({ ...route(), dateFlex: 'WEEKENDS', dateFrom: day(0), dateTo: day(60) })).expect(201);
      const anytime = await post(user, trip({ ...route(), dateFlex: 'ANYTIME', dateFrom: day(10), dateTo: day(102) })).expect(201);
      expect(weekends.body).toMatchObject({ dateFlex: 'WEEKENDS', dateFrom: day(0), dateTo: day(60) });
      expect(anytime.body).toMatchObject({ dateFlex: 'ANYTIME', dateFrom: day(10), dateTo: day(102) });

      const mine = await ctx.http().get('/trips/mine').set(bearer(user.accessToken)).expect(200);
      expect(mine.body.map((t: { dateFlex: string }) => t.dateFlex)).toEqual(['ANYTIME', 'WEEKENDS']);
    });

    it('is FIXED when dateFlex is left out, and the stored row says so', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const created = (await post(user, trip(route())).expect(201)).body;
      expect(created.dateFlex).toBe('FIXED');
      expect((await ctx.prisma.trip.findUniqueOrThrow({ where: { id: created.id } })).dateFlex).toBe('FIXED');
    });

    it.each([
      ['an unknown dateFlex', () => ({ dateFlex: 'SOMETIME' })],
      ['a FIXED span over 30 days', () => ({ dateFlex: 'FIXED', dateFrom: day(10), dateTo: day(41) })],
      ['a WEEKENDS span over 92 days', () => ({ dateFlex: 'WEEKENDS', dateFrom: day(0), dateTo: day(93) })],
      ['an ANYTIME span over 92 days', () => ({ dateFlex: 'ANYTIME', dateFrom: day(0), dateTo: day(93) })],
      ['an ANYTIME start in the past', () => ({ dateFlex: 'ANYTIME', dateFrom: day(-1), dateTo: day(40) })],
      ['an ANYTIME end before the start', () => ({ dateFlex: 'ANYTIME', dateFrom: day(40), dateTo: day(39) })],
      ['an ANYTIME start more than 365 days ahead', () => ({ dateFlex: 'ANYTIME', dateFrom: day(366), dateTo: day(400) })],
    ])('answers 400 for %s', async (_label, override) => {
      const user = await loginWithCompleteProfile(ctx);
      await post(user, trip({ ...route(), ...override() })).expect(400);
    });

    it('answers 400 "Pick a range with a weekend in it" for WEEKENDS without a Saturday or Sunday, and takes the same range as ANYTIME', async () => {
      const user = await loginWithCompleteProfile(ctx);
      const weekdays = { dateFrom: day(monday), dateTo: day(monday + 4) };

      const res = await post(user, trip({ ...route(), ...weekdays, dateFlex: 'WEEKENDS' })).expect(400);
      expect(res.body.message).toBe('Pick a range with a weekend in it');
      await post(user, trip({ ...route(), ...weekdays, dateFlex: 'ANYTIME' })).expect(201);
      await post(user, trip({ ...route(), dateFrom: day(monday), dateTo: day(monday + 5), dateFlex: 'WEEKENDS' })).expect(201);
    });

    it('puts dateFlex on deck cards, and matches by plain overlap: a weekday trip sees a WEEKENDS trip, and a trip outside the window stays hidden', async () => {
      const me = await loginWithCompleteProfile(ctx);
      const weekdayTrip = (await post(me, trip({ sourceCityId: cities.jaipur, destCityId: deckCity, dateFrom: day(monday), dateTo: day(monday + 2) })).expect(201)).body.id;
      const flexOwner = await loginWithCompleteProfile(ctx, { name: 'Flexible' });
      const outsideOwner = await loginWithCompleteProfile(ctx, { name: 'Outside' });
      const fixedOwner = await loginWithCompleteProfile(ctx, { name: 'Fixed' });
      await post(flexOwner, trip({ sourceCityId: cities.jaipur, destCityId: deckCity, dateFlex: 'WEEKENDS', dateFrom: day(0), dateTo: day(monday + 30) })).expect(201);
      await post(outsideOwner, trip({ sourceCityId: cities.jaipur, destCityId: deckCity, dateFlex: 'ANYTIME', dateFrom: day(monday + 10), dateTo: day(monday + 60) })).expect(201);
      await post(fixedOwner, trip({ sourceCityId: cities.jaipur, destCityId: deckCity, dateFrom: day(monday + 1), dateTo: day(monday + 3) })).expect(201);

      const items = (await deck(me, weekdayTrip).expect(200)).body.items as { dateFlex: string; owner: { name: string } }[];

      expect(items.map((i) => [i.owner.name, i.dateFlex]).sort()).toEqual([
        ['Fixed', 'FIXED'],
        ['Flexible', 'WEEKENDS'],
      ]);
    });
  });
});
