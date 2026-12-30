import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

// Nearby destinations: a trip to Manali also meets trips to Kullu (about 32 km) and Kasol (about 28 km), not Shimla (about 126 km).
describe('nearby destinations (e2e)', () => {
  let ctx: TestContext;
  let city: Record<'jaipur' | 'manali' | 'kullu' | 'kasol' | 'shimla', number>;
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  // The cities are made in the same order with the same coordinates in every test: the app keeps the city list after the first deck request.
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    const make = (name: string, lat: number | null, lng: number | null) => ctx.prisma.city.create({ data: { name, state: 'X', lat, lng } }).then((c) => c.id);
    city = {
      jaipur: await make('Jaipur', 26.9124, 75.7873),
      manali: await make('Manali', 32.2396, 77.1887),
      kullu: await make('Kullu', 31.9592, 77.1089),
      kasol: await make('Kasol', 32.01, 77.315),
      shimla: await make('Shimla', 31.1048, 77.1734),
    };
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
  });
  const user = (name: string, gender: 'MALE' | 'FEMALE' = 'FEMALE') => loginVerified(ctx, { gender, name });
  const postTrip = async (who: Session, destination: keyof typeof city, overrides = {}) =>
    (await api(who).post('/trips').send({ sourceCityId: city.jaipur, destCityId: city[destination], dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', ...overrides }).expect(201)).body as {
      id: string;
      includeNearby: boolean;
    };
  const deck = (who: Session, tripId: string, after?: string) => api(who).get(`/trips/${tripId}/deck`).query(after ? { after } : {});
  const deckItems = async (who: Session, tripId: string) => (await deck(who, tripId).expect(200)).body.items as { id: string; distanceKm: number | null; destCity: { name: string } }[];
  const swipe = (who: Session, tripId: string, targetTripId: string, action: 'LIKE' | 'PASS' = 'LIKE') => api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action });

  describe('POST /trips and the trip views', () => {
    it('stores includeNearby, true when it is left out, and returns it in the trip, my trips and every deck card', async () => {
      const me = await user('Asha');
      const left = await postTrip(me, 'manali');
      const off = await postTrip(me, 'kullu', { includeNearby: false });
      const on = await postTrip(me, 'kasol', { includeNearby: true });

      expect([left.includeNearby, off.includeNearby, on.includeNearby]).toEqual([true, false, true]);
      const mine = (await api(me).get('/trips/mine').expect(200)).body as { id: string; includeNearby: boolean }[];
      expect(Object.fromEntries(mine.map((t) => [t.id, t.includeNearby]))).toEqual({ [left.id]: true, [off.id]: false, [on.id]: true });
      expect((await ctx.prisma.trip.findUniqueOrThrow({ where: { id: off.id } })).includeNearby).toBe(false);

      const other = await user('Bala', 'MALE');
      const theirs = await postTrip(other, 'manali');
      const card = (await deck(me, left.id).expect(200)).body.items[0];
      expect(card).toMatchObject({ id: theirs.id, includeNearby: true, distanceKm: null });
    });

    it('answers 400 when includeNearby is not a boolean', async () => {
      const me = await user('Asha');
      for (const includeNearby of ['false', 0, null]) {
        await api(me).post('/trips').send({ sourceCityId: city.jaipur, destCityId: city.manali, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', includeNearby }).expect(400);
      }
    });
  });

  describe('the deck', () => {
    it('shows the same city first, then nearby ones with their distance, and hides a city beyond 50 km', async () => {
      const me = await user('Asha');
      const mine = await postTrip(me, 'manali');
      const other = await user('Bala', 'MALE');
      const kullu = await postTrip(other, 'kullu', { dateFrom: day(10), dateTo: day(11) });
      const kasol = await postTrip(other, 'kasol', { dateFrom: day(11), dateTo: day(12) });
      await postTrip(other, 'shimla');
      const manaliLate = await postTrip(other, 'manali', { dateFrom: day(12), dateTo: day(12) });
      const manaliEarly = await postTrip(other, 'manali', { dateFrom: day(10), dateTo: day(10) });

      const items = await deckItems(me, mine.id);

      // Kullu goes earlier than Manali by date, but the same city still comes first.
      expect(items.map((item) => [item.id, item.destCity.name, item.distanceKm])).toEqual([
        [manaliEarly.id, 'Manali', null],
        [manaliLate.id, 'Manali', null],
        [kullu.id, 'Kullu', 32],
        [kasol.id, 'Kasol', 28],
      ]);
    });

    it('is the same from the other side: a trip to Kasol sees Manali and Kullu', async () => {
      const me = await user('Asha');
      const mine = await postTrip(me, 'kasol');
      const other = await user('Bala', 'MALE');
      const manali = await postTrip(other, 'manali');
      const kullu = await postTrip(other, 'kullu', { dateFrom: day(11), dateTo: day(12) });
      await postTrip(other, 'shimla');

      const items = await deckItems(me, mine.id);

      expect(items.map((item) => [item.id, item.distanceKm])).toEqual([
        [manali.id, 28],
        [kullu.id, 20],
      ]);
    });

    it('needs the switch on in both trips: either side off means the same city only', async () => {
      const me = await user('Asha');
      const other = await user('Bala', 'MALE');
      for (const [mine, theirs] of [[true, true], [true, false], [false, true], [false, false]]) {
        const myTrip = await postTrip(me, 'manali', { includeNearby: mine });
        const theirNearby = await postTrip(other, 'kullu', { includeNearby: theirs });
        const theirSame = await postTrip(other, 'manali', { includeNearby: theirs });

        const mySeeing = (await deckItems(me, myTrip.id)).map((item) => item.id).sort();
        expect(mySeeing).toEqual((mine && theirs ? [theirNearby.id, theirSame.id] : [theirSame.id]).sort());
        // And the other person's Kullu trip sees my Manali trip under the same condition.
        const theirSeeing = (await deckItems(other, theirNearby.id)).map((item) => item.id);
        expect(theirSeeing.includes(myTrip.id)).toBe(mine && theirs);

        await api(me).post(`/trips/${myTrip.id}/close`).expect(204);
        await api(other).post(`/trips/${theirNearby.id}/close`).expect(204);
        await api(other).post(`/trips/${theirSame.id}/close`).expect(204);
      }
    });

    it('keeps the two-way gender rule and the date rule for nearby trips', async () => {
      const me = await user('Asha', 'FEMALE');
      const mine = await postTrip(me, 'manali', { lookingFor: 'WOMEN' });
      const man = await user('Bala', 'MALE');
      const woman = await user('Chitra', 'FEMALE');
      await postTrip(man, 'kullu'); // I only look for women
      await postTrip(woman, 'kullu', { dateFrom: day(20), dateTo: day(22) }); // dates do not overlap
      const fits = await postTrip(woman, 'kullu');

      expect((await deckItems(me, mine.id)).map((item) => item.id)).toEqual([fits.id]);
    });

    it('pages from the last card of the same city into the nearby ones, with no gap or duplicate, and from a cursor that left the deck', async () => {
      const me = await user('Asha');
      const mine = await postTrip(me, 'manali');
      const owner = await user('Bala', 'MALE');
      // 21 trips to Manali and 6 to Kullu, made directly: one person may only have 10 open trips.
      const make = (destCityId: number, i: number) =>
        ctx.prisma.trip.create({ data: { ownerId: owner.user.id, sourceCityId: city.jaipur, destCityId, dateFrom: new Date(`${day(10 + (i % 3))}T00:00:00Z`), dateTo: new Date(`${day(12)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' } });
      const same = await Promise.all(Array.from({ length: 21 }, (_, i) => make(city.manali, i)));
      const near = await Promise.all(Array.from({ length: 6 }, (_, i) => make(city.kullu, i)));
      const byDateThenId = (a: { dateFrom: Date; id: string }, b: { dateFrom: Date; id: string }) => a.dateFrom.getTime() - b.dateFrom.getTime() || (a.id < b.id ? -1 : 1);
      const expected = [...same.sort(byDateThenId), ...near.sort(byDateThenId)].map((trip) => trip.id);

      const first = (await deck(me, mine.id).expect(200)).body;
      expect(first.hasMore).toBe(true);
      expect(first.items.map((item: { id: string }) => item.id)).toEqual(expected.slice(0, 20));
      const second = (await deck(me, mine.id, first.items.at(-1).id).expect(200)).body;
      expect(second.hasMore).toBe(false);
      expect(second.items.map((item: { id: string; distanceKm: number | null }) => [item.id, item.distanceKm])).toEqual([[expected[20], null], ...expected.slice(21).map((id) => [id, 32])]);

      // Pass the last same-city card, so it leaves the deck, and carry on from it.
      await swipe(me, mine.id, expected[20], 'PASS').expect(201);
      const third = (await deck(me, mine.id, expected[20]).expect(200)).body;
      expect(third.items.map((item: { id: string }) => item.id)).toEqual(expected.slice(21));
    });
  });

  describe('swipes and matches across nearby destinations', () => {
    it('a mutual LIKE between a trip to Manali and a trip to Kullu matches, and the request item carries includeNearby', async () => {
      const a = await user('Anita');
      const b = await user('Bala', 'MALE');
      const tripA = await postTrip(a, 'manali');
      const tripB = await postTrip(b, 'kullu', { includeNearby: true });

      expect((await swipe(a, tripA.id, tripB.id).expect(201)).body).toEqual({ matched: false });
      const matched = (await swipe(b, tripB.id, tripA.id).expect(201)).body;

      expect(matched).toEqual({ matched: true, requestId: expect.any(String) });
      const requests = (await api(a).get('/requests').expect(200)).body as { trip: { includeNearby: boolean; destCity: { name: string } } }[];
      expect(requests).toHaveLength(1);
      expect(requests[0].trip).toMatchObject({ includeNearby: true, destCity: { name: 'Manali' } }); // the trip the second liker liked
    });

    it('answers 404 for a swipe on a trip beyond 50 km, and on a nearby trip with the switch off on either side', async () => {
      const a = await user('Anita');
      const b = await user('Bala', 'MALE');
      const tripA = await postTrip(a, 'manali');
      const shimla = await postTrip(b, 'shimla');
      const kulluOff = await postTrip(b, 'kullu', { includeNearby: false });
      await swipe(a, tripA.id, shimla.id).expect(404);
      await swipe(a, tripA.id, kulluOff.id).expect(404);

      const tripAOff = await postTrip(a, 'manali', { includeNearby: false });
      const kulluOn = await postTrip(b, 'kullu');
      await swipe(a, tripAOff.id, kulluOn.id).expect(404);
      expect(await ctx.prisma.request.count()).toBe(0);
    });

    it('turning the switch off after one like hides the match: the second like is 404 and no request is made', async () => {
      const a = await user('Anita');
      const b = await user('Bala', 'MALE');
      const tripA = await postTrip(a, 'manali');
      const tripB = await postTrip(b, 'kasol');
      await swipe(a, tripA.id, tripB.id).expect(201);
      await ctx.prisma.trip.update({ where: { id: tripA.id }, data: { includeNearby: false } });

      await swipe(b, tripB.id, tripA.id).expect(404);
      expect(await ctx.prisma.request.count()).toBe(0);
    });

    it('a group trip to Kullu takes a join request from a trip to Manali, and the group item carries includeNearby', async () => {
      const host = await user('Hema');
      const guest = await user('Ira', 'MALE');
      const group = await postTrip(host, 'kullu');
      await api(host).post(`/trips/${group.id}/group`).expect(204);
      const mine = await postTrip(guest, 'manali');

      expect((await deckItems(guest, mine.id)).map((item) => item.id)).toEqual([group.id]);
      await api(guest).post(`/trips/${mine.id}/join-requests`).send({ targetTripId: group.id }).expect(201);

      const groups = (await api(host).get('/groups').expect(200)).body as { trip: { includeNearby: boolean } }[];
      expect(groups[0].trip.includeNearby).toBe(true);
    });
  });
});
