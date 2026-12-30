import { TripsService } from '../src/trips/trips.service';
import { addDays, startOfTodayIST, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, loginWithCompleteProfile, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Gender = 'MALE' | 'FEMALE' | 'OTHER';
type Dest = 'jaipur' | 'manali' | 'kullu' | 'kasol' | 'shimla';

// "A new traveller on my route": posting a trip tells the owners whose deck now shows it.
describe('new traveller on my route (e2e)', () => {
  let ctx: TestContext;
  let trips: TripsService;
  let city: Record<Dest, number>;
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    trips = ctx.app.get(TripsService);
  });
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    ctx.pushes.length = 0;
    await ctx.settle();
    const make = (name: string, lat: number, lng: number) => ctx.prisma.city.create({ data: { name, state: 'X', lat, lng } }).then((c) => c.id);
    city = {
      jaipur: await make('Jaipur', 26.9124, 75.7873),
      manali: await make('Manali', 32.2396, 77.1887),
      kullu: await make('Kullu', 31.9592, 77.1089),
      kasol: await make('Kasol', 32.01, 77.315),
      shimla: await make('Shimla', 31.1048, 77.1734),
    };
  });

  const settle = () => ctx.settle();
  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    patch: (path: string) => ctx.http().patch(path).set(bearer(who.accessToken)),
  });
  const user = (name: string, gender: Gender = 'FEMALE') => loginVerified(ctx, { gender, name });
  const tripBody = (dest: Dest, overrides = {}) => ({ sourceCityId: city.jaipur, destCityId: city[dest], dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', ...overrides });
  const postTrip = async (who: Session, dest: Dest = 'manali', overrides = {}) => (await api(who).post('/trips').send(tripBody(dest, overrides)).expect(201)).body as { id: string };
  const rowsOf = (userId: string) => ctx.prisma.notification.findMany({ where: { userId, type: 'NEW_TRAVELLER' }, orderBy: { createdAt: 'asc' } });
  // The pushes for "new traveller", whatever else was sent.
  const routePushes = () => ctx.pushes.filter((sent) => sent.push.url.startsWith('search?trip='));
  const routePushesTo = (userId: string) => routePushes().filter((sent) => sent.userIds.includes(userId));
  const inDeck = async (who: Session, myTripId: string, tripId: string) => {
    const res = await api(who).get(`/trips/${myTripId}/deck`);
    return res.status === 200 && (res.body.items as { id: string }[]).some((item) => item.id === tripId);
  };

  describe('who is told', () => {
    type Case = {
      name: string;
      expected: boolean;
      recipient?: { gender?: Gender; dest?: Dest; trip?: object };
      poster?: { gender?: Gender; dest?: Dest; trip?: object; verified?: boolean };
      // Runs after the recipient's trip exists and before the poster posts.
      before?: (who: { recipient: Session; poster: Session; recipientTripId: string }) => Promise<void>;
    };
    const cases: Case[] = [
      { name: 'the same city', expected: true },
      { name: 'the same city, poster not ID-verified (founder decision: verified or not)', expected: true, poster: { verified: false } },
      { name: 'the same city, trips share only one day', expected: true, poster: { trip: { dateFrom: day(12), dateTo: day(14) } } },
      { name: 'nearby city, both switches on', expected: true, recipient: { dest: 'manali' }, poster: { dest: 'kullu' } },
      { name: 'nearby city, the new trip has the switch off', expected: false, recipient: { dest: 'manali' }, poster: { dest: 'kullu', trip: { includeNearby: false } } },
      { name: 'nearby city, the recipient trip has the switch off', expected: false, recipient: { dest: 'manali', trip: { includeNearby: false } }, poster: { dest: 'kullu' } },
      { name: 'a city beyond 50 km', expected: false, recipient: { dest: 'manali' }, poster: { dest: 'shimla' } },
      { name: 'no date overlap', expected: false, poster: { trip: { dateFrom: day(20), dateTo: day(22) } } },
      { name: 'the recipient wants women only and the poster is a man', expected: false, recipient: { trip: { lookingFor: 'WOMEN' } }, poster: { gender: 'MALE' } },
      { name: 'the new trip is for women only and the recipient is a man', expected: false, recipient: { gender: 'MALE' }, poster: { trip: { lookingFor: 'WOMEN' } } },
      { name: 'women only on both sides, two women', expected: true, recipient: { trip: { lookingFor: 'WOMEN' } }, poster: { trip: { lookingFor: 'WOMEN' } } },
      {
        name: 'the recipient blocked the poster',
        expected: false,
        before: async ({ recipient, poster }) => void (await api(recipient).post('/blocks').send({ userId: poster.user.id }).expect(204)),
      },
      {
        name: 'the poster blocked the recipient',
        expected: false,
        before: async ({ recipient, poster }) => void (await api(poster).post('/blocks').send({ userId: recipient.user.id }).expect(204)),
      },
      {
        name: 'the recipient is banned',
        expected: false,
        before: async ({ recipient }) => void (await ctx.prisma.user.update({ where: { id: recipient.user.id }, data: { bannedAt: new Date() } })),
      },
      {
        name: 'the recipient trip is a group trip (no deck)',
        expected: false,
        before: async ({ recipient, recipientTripId }) => void (await api(recipient).post(`/trips/${recipientTripId}/group`).expect(204)),
      },
      {
        name: 'the recipient trip is closed',
        expected: false,
        before: async ({ recipient, recipientTripId }) => void (await api(recipient).post(`/trips/${recipientTripId}/close`).expect(204)),
      },
    ];

    it.each(cases)('notified equals "appears in the deck": $name -> $expected', async ({ expected, recipient: r = {}, poster: p = {}, before }) => {
      const recipient = await user('Ria', r.gender);
      const poster = p.verified === false ? await loginWithCompleteProfile(ctx, { gender: p.gender ?? 'FEMALE', name: 'Asha Rao' }) : await user('Asha Rao', p.gender);
      const recipientTrip = await postTrip(recipient, r.dest, r.trip);
      await before?.({ recipient, poster, recipientTripId: recipientTrip.id });
      ctx.pushes.length = 0;

      const posted = await postTrip(poster, p.dest, p.trip);
      await settle();

      const notified = (await rowsOf(recipient.user.id)).some((row) => row.tripId === recipientTrip.id && row.targetTripId === posted.id);
      expect(notified).toBe(await inDeck(recipient, recipientTrip.id, posted.id));
      expect(notified).toBe(expected);
      // The switch is on by default, so a first row of the day comes with a push, and nothing else does.
      expect(routePushesTo(recipient.user.id)).toHaveLength(expected ? 1 : 0);
      expect(await rowsOf(poster.user.id)).toHaveLength(0);
    });

    it('does not tell the poster about their own other trips, and writes the row for the new trip only', async () => {
      const poster = await user('Asha Rao');
      await postTrip(poster);
      await settle();
      await postTrip(poster);
      await settle();
      expect(await ctx.prisma.notification.count({ where: { type: 'NEW_TRAVELLER' } })).toBe(0);
      expect(routePushes()).toHaveLength(0);
    });

    it('writes one row per matching trip but one push per person, and the push opens the trip with the earliest dates', async () => {
      const recipient = await user('Ria');
      const later = await postTrip(recipient, 'manali', { dateFrom: day(11), dateTo: day(12) });
      const earlier = await postTrip(recipient, 'manali', { dateFrom: day(10), dateTo: day(11) });
      const poster = await user('Asha Rao');
      const posted = await postTrip(poster);
      await settle();

      const rows = await rowsOf(recipient.user.id);
      expect(rows.map((row) => row.tripId).sort()).toEqual([earlier.id, later.id].sort());
      expect(rows.every((row) => row.targetTripId === posted.id)).toBe(true);
      expect(routePushes()).toHaveLength(1);
      expect(routePushes()[0].push.url).toBe(`search?trip=${earlier.id}`);
    });
  });

  describe('what the push says', () => {
    it('names the destination and the poster, the dates, and opens the recipient trip deck', async () => {
      const recipient = await user('Ria');
      const mine = await postTrip(recipient);
      const poster = await user('Asha Rao');
      await postTrip(poster);
      await settle();

      expect(routePushes()).toEqual([
        {
          userIds: [recipient.user.id],
          push: {
            title: 'New traveller to Manali',
            body: expect.stringMatching(/^Asha is going \d{1,2} [A-Z][a-z]{2} – \d{1,2} [A-Z][a-z]{2}$/),
            url: `search?trip=${mine.id}`,
            tag: `new-traveller-${mine.id}`,
          },
        },
      ]);
    });
  });

  describe('one push per recipient trip per IST day', () => {
    it('writes a row for every new traveller but pushes once a day, and again after the next IST midnight', async () => {
      const recipient = await user('Ria');
      const mine = await postTrip(recipient);
      const poster = await user('Asha Rao');
      const first = await postTrip(poster);
      await settle();
      const second = await postTrip(poster, 'manali', { dateFrom: day(11), dateTo: day(13) });
      await settle();

      expect((await rowsOf(recipient.user.id)).map((row) => row.targetTripId).sort()).toEqual([first.id, second.id].sort());
      expect(routePushesTo(recipient.user.id)).toHaveLength(1);

      // Posts that arrive after the next midnight in India count as a new day. `now` is injected, the way the dates module takes it everywhere.
      const nextDay = new Date(startOfTodayIST().getTime() + 25 * 60 * 60 * 1000);
      const trip = async (offset: number) => {
        const created = await ctx.prisma.trip.create({
          data: { ownerId: poster.user.id, sourceCityId: city.jaipur, destCityId: city.manali, dateFrom: new Date(`${day(offset)}T00:00:00Z`), dateTo: new Date(`${day(offset + 1)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
          include: { sourceCity: true, destCity: true },
        });
        return created;
      };
      const me = { id: poster.user.id, name: 'Asha Rao', gender: 'FEMALE' as const };
      await trips.announceNewTrip(await trip(10), me, nextDay);
      expect(routePushesTo(recipient.user.id)).toHaveLength(2);
      await trips.announceNewTrip(await trip(11), me, new Date(nextDay.getTime() + 60 * 60 * 1000));
      expect(routePushesTo(recipient.user.id)).toHaveLength(2);
      expect(await rowsOf(recipient.user.id)).toHaveLength(4);
      expect(routePushesTo(recipient.user.id).map((sent) => sent.push.url)).toEqual([`search?trip=${mine.id}`, `search?trip=${mine.id}`]);
    });

    it('holds when trips are posted in parallel: exactly one push for each recipient trip', async () => {
      const recipients = [await user('Ria'), await user('Rani')];
      // The two recipient trips do not overlap, so they do not match each other; every poster matches both.
      const mine = [await postTrip(recipients[0], 'manali', { dateFrom: day(10), dateTo: day(11) }), await postTrip(recipients[1], 'manali', { dateFrom: day(12), dateTo: day(13) })];
      const posters = await Promise.all(Array.from({ length: 8 }, (_, i) => user(`Poster ${i}`)));
      await Promise.all(posters.map((poster) => postTrip(poster, 'manali', { dateFrom: day(10), dateTo: day(13) })));
      await settle();

      for (const [index, recipient] of recipients.entries()) {
        expect(await rowsOf(recipient.user.id)).toHaveLength(8);
        expect(routePushesTo(recipient.user.id).map((sent) => sent.push.url)).toEqual([`search?trip=${mine[index].id}`]);
      }
    });
  });

  describe('the switch', () => {
    it('writes the row but sends no push when the owner turned it off, and match and message pushes still arrive', async () => {
      const recipient = await user('Ria');
      await api(recipient).patch('/me').send({ notifyNewTravellers: false }).expect(200);
      const mine = await postTrip(recipient);
      const other = await user('Bala', 'MALE');
      const theirs = await postTrip(other);
      await settle();

      expect(await rowsOf(recipient.user.id)).toHaveLength(1);
      expect(routePushes()).toHaveLength(0);

      await api(recipient).post(`/trips/${mine.id}/swipes`).send({ targetTripId: theirs.id, action: 'LIKE' }).expect(201);
      const match = await api(other).post(`/trips/${theirs.id}/swipes`).send({ targetTripId: mine.id, action: 'LIKE' }).expect(201);
      await api(other).post(`/requests/${match.body.requestId}/messages`).send({ body: 'Hello' }).expect(201);

      expect(ctx.pushes.filter((sent) => sent.userIds.includes(recipient.user.id)).map((sent) => sent.push.title)).toEqual(['New match on Saathi', 'New message']);
      expect(routePushes()).toHaveLength(0);
    });

    it('an opted-out first row of the day still uses the day up: turning the switch on later does not push until the next day', async () => {
      const recipient = await user('Ria');
      await api(recipient).patch('/me').send({ notifyNewTravellers: false }).expect(200);
      await postTrip(recipient);
      const poster = await user('Asha Rao');
      await postTrip(poster);
      await settle();
      expect(routePushes()).toHaveLength(0);

      await api(recipient).patch('/me').send({ notifyNewTravellers: true }).expect(200);
      await postTrip(poster, 'manali', { dateFrom: day(11), dateTo: day(12) });
      await settle();
      expect(routePushes()).toHaveLength(0);
      expect(await rowsOf(recipient.user.id)).toHaveLength(2);
    });
  });

  describe('PATCH /me and GET /me', () => {
    it('returns the switch (true for a new user), saves it, and leaves it alone when a patch does not mention it', async () => {
      const me = await user('Ria');
      expect((await api(me).get('/me').expect(200)).body.notifyNewTravellers).toBe(true);

      expect((await api(me).patch('/me').send({ notifyNewTravellers: false }).expect(200)).body.notifyNewTravellers).toBe(false);
      expect((await api(me).get('/me').expect(200)).body.notifyNewTravellers).toBe(false);
      await api(me).patch('/me').send({ bio: 'Hills' }).expect(200);
      expect((await api(me).get('/me').expect(200)).body.notifyNewTravellers).toBe(false);
      expect((await api(me).patch('/me').send({ notifyNewTravellers: true }).expect(200)).body.notifyNewTravellers).toBe(true);
    });

    it.each(['no', 0, null])('refuses %p with 400', async (value) => {
      const me = await user('Ria');
      await api(me).patch('/me').send({ notifyNewTravellers: value }).expect(400);
    });
  });

  describe('GET /notifications', () => {
    const list = async (who: Session) => (await api(who).get('/notifications').expect(200)).body as { items: Record<string, unknown>[]; unreadCount: number };

    it('shows a new traveller as { id, type, read, createdAt, otherUser, requestId: null, tripId, trip }', async () => {
      const recipient = await user('Ria');
      const mine = await postTrip(recipient);
      const poster = await user('Asha Rao');
      await postTrip(poster, 'manali', { dateFrom: day(11), dateTo: day(13) });
      await settle();

      expect(await list(recipient)).toEqual({
        items: [
          {
            id: expect.any(String),
            type: 'NEW_TRAVELLER',
            read: false,
            createdAt: expect.any(String),
            otherUser: { id: poster.user.id, name: 'Asha Rao' },
            requestId: null,
            tripId: mine.id,
            trip: { destCity: 'Manali', dateFrom: day(11), dateTo: day(13) },
          },
        ],
        unreadCount: 1,
      });
    });

    it('hides the item, and does not count it, after a block either way, a ban or a deletion of the poster', async () => {
      const recipient = await user('Ria');
      await postTrip(recipient);
      const posters = [await user('Asha Rao'), await user('Bela Rao'), await user('Chitra Rao'), await user('Divya Rao')];
      for (const poster of posters) await postTrip(poster);
      await settle();
      expect((await list(recipient)).items).toHaveLength(4);

      await api(recipient).post('/blocks').send({ userId: posters[0].user.id }).expect(204);
      await api(posters[1]).post('/blocks').send({ userId: recipient.user.id }).expect(204);
      await ctx.prisma.user.update({ where: { id: posters[2].user.id }, data: { bannedAt: new Date() } });
      let shown = await list(recipient);
      expect(shown.items.map((item) => (item.otherUser as { id: string }).id)).toEqual([posters[3].user.id]);
      expect(shown.unreadCount).toBe(1);

      await ctx.prisma.user.update({ where: { id: posters[3].user.id }, data: { deletedAt: new Date() } });
      shown = await list(recipient);
      expect(shown).toEqual({ items: [], unreadCount: 0 });
    });

    it('hides the item once the poster closes their trip', async () => {
      const recipient = await user('Ria');
      await postTrip(recipient);
      const poster = await user('Asha Rao');
      const theirs = await postTrip(poster);
      await settle();
      expect((await list(recipient)).items).toHaveLength(1);

      await api(poster).post(`/trips/${theirs.id}/close`).expect(204);
      expect(await list(recipient)).toEqual({ items: [], unreadCount: 0 });
    });

    it('keeps the MATCH and MESSAGE items as they were, with the new fields empty', async () => {
      const a = await user('Anita', 'FEMALE');
      const b = await user('Bala', 'MALE');
      const tripA = await postTrip(a);
      const tripB = await postTrip(b);
      await settle();
      await api(a).post(`/trips/${tripA.id}/swipes`).send({ targetTripId: tripB.id, action: 'LIKE' }).expect(201);
      const match = await api(b).post(`/trips/${tripB.id}/swipes`).send({ targetTripId: tripA.id, action: 'LIKE' }).expect(201);
      await api(b).post(`/requests/${match.body.requestId}/messages`).send({ body: 'Hello' }).expect(201);

      const items = (await list(a)).items.filter((item) => item.type !== 'NEW_TRAVELLER');
      expect(items.map((item) => item.type).sort()).toEqual(['MATCH', 'MESSAGE']);
      for (const item of items) {
        expect(item).toEqual({
          id: expect.any(String),
          type: item.type,
          requestId: match.body.requestId,
          read: false,
          createdAt: expect.any(String),
          otherUser: { id: b.user.id, name: 'Bala' },
          tripId: null,
          trip: null,
        });
      }
    });
  });

  describe('opening the deck', () => {
    it('marks the new-traveller rows of that trip as read, not those of another trip, and not when it pages with a cursor', async () => {
      const recipient = await user('Ria');
      const one = await postTrip(recipient, 'manali', { dateFrom: day(10), dateTo: day(11) });
      const two = await postTrip(recipient, 'manali', { dateFrom: day(11), dateTo: day(12) });
      const posters = [await user('Asha Rao'), await user('Bela Rao')];
      const posted = [await postTrip(posters[0]), await postTrip(posters[1])];
      await settle();
      const unread = async () => (await rowsOf(recipient.user.id)).filter((row) => !row.read).map((row) => row.tripId).sort();
      expect(await unread()).toEqual([one.id, one.id, two.id, two.id].sort());

      await api(recipient).get(`/trips/${one.id}/deck`).query({ after: posted[0].id }).expect(200);
      expect(await unread()).toHaveLength(4);

      await api(recipient).get(`/trips/${one.id}/deck`).expect(200);
      expect(await unread()).toEqual([two.id, two.id]);
      expect((await api(recipient).get('/notifications').expect(200)).body.unreadCount).toBe(2);
    });
  });

  describe('the cap', () => {
    it('writes 500 rows and sends 500 pushes when 501 trips match', async () => {
      const owners = await ctx.prisma.user.createManyAndReturn({
        data: Array.from({ length: 501 }, (_, i) => ({ phone: `+9170000${String(i).padStart(5, '0')}`, name: `Traveller ${i}`, gender: 'FEMALE' as const, dob: new Date('1995-04-10'), homeCityId: city.jaipur, languages: ['English'], photoKey: 'photos/x/y.jpg' })),
        select: { id: true },
      });
      await ctx.prisma.trip.createMany({
        data: owners.map((owner) => ({ ownerId: owner.id, sourceCityId: city.jaipur, destCityId: city.manali, dateFrom: new Date(`${day(10)}T00:00:00Z`), dateTo: new Date(`${day(12)}T00:00:00Z`), mode: 'BUS' as const, lookingFor: 'ANY' as const })),
      });
      const poster = await user('Asha Rao');
      await postTrip(poster);
      await settle();

      expect(await ctx.prisma.notification.count({ where: { type: 'NEW_TRAVELLER' } })).toBe(500);
      expect(routePushes()).toHaveLength(500);
    });
  });
});
