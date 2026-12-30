import { Logger } from '@nestjs/common';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

// The fake ticket client (NODE_ENV=test) decides by the first digit: 9 unavailable, 8 not found, 7 waitlisted, 6 cancelled, 5 busy, else confirmed
// on train 12951, coach B4, with the journey date today in India plus the last two digits as days.
const pnr = (firstDigit: number, days = 12) => `${firstDigit}2345678${String(days).padStart(2, '0')}`;
const CONFIRMED = pnr(1);
const TRAIN = { number: '12951', coach: 'B4' };

describe('train ticket, "same train" (e2e)', () => {
  let ctx: TestContext;
  let route: { sourceCityId: number; destCityId: number };
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    await ctx.settle();
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    put: (path: string) => ctx.http().put(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const user = (name = 'Asha') => loginVerified(ctx, { gender: 'FEMALE', name });
  // The trip window is day 10 to day 14; the default ticket runs on day 12.
  const postTrip = async (who: Session, overrides = {}) =>
    (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(14), mode: 'TRAIN', lookingFor: 'ANY', ...overrides }).expect(201)).body.id as string;
  const putTrain = (who: Session, tripId: string, number: unknown = CONFIRMED) => api(who).put(`/trips/${tripId}/train`).send({ pnr: number });
  const ticketed = async (who: Session, number = CONFIRMED) => {
    const id = await postTrip(who);
    await putTrain(who, id, number).expect(200);
    return id;
  };
  const deckOf = async (who: Session, tripId: string, query = '') => (await api(who).get(`/trips/${tripId}/deck${query}`).expect(200)).body.items as { id: string; sameTrain: unknown }[];
  const like = (who: Session, tripId: string, targetTripId: string) => api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action: 'LIKE' });
  const match = async (first: Session, firstTrip: string, second: Session, secondTrip: string) => {
    await like(first, firstTrip, secondTrip).expect(201);
    return (await like(second, secondTrip, firstTrip).expect(201)).body.requestId as string;
  };
  const trainOf = (tripId: string) => ctx.prisma.trip.findUniqueOrThrow({ where: { id: tripId }, select: { trainNumber: true, trainName: true, trainDate: true, trainCoach: true } });

  // Every column of every table, cast to text: finds the number in a text, array, enum or date column alike.
  async function columnsHolding(needle: string) {
    const columns = await ctx.prisma.$queryRaw<{ table_name: string; column_name: string }[]>`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public'`;
    const hits: string[] = [];
    for (const { table_name, column_name } of columns) {
      const rows = await ctx.prisma.$queryRawUnsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM "${table_name}" WHERE "${column_name}"::text LIKE $1`, `%${needle}%`);
      if (rows[0].n > 0) hits.push(`${table_name}.${column_name}`);
    }
    return hits;
  }

  // Everything the server prints or logs while `work` runs: the Nest logger, the process streams and the console.
  async function captureOutput(work: () => Promise<void>) {
    const lines: string[] = [];
    const text = (value: unknown) => (typeof value === 'string' ? value : value instanceof Error ? `${value.message}\n${value.stack}` : JSON.stringify(value));
    const restore: (() => void)[] = [];
    for (const stream of [process.stdout, process.stderr]) {
      const original = stream.write.bind(stream) as (...args: unknown[]) => boolean;
      const spy = jest.spyOn(stream, 'write').mockImplementation(((chunk: unknown, ...rest: unknown[]) => (lines.push(String(chunk)), original(chunk, ...rest))) as never);
      restore.push(() => spy.mockRestore());
    }
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose', 'fatal'] as const) {
      const spy = jest.spyOn(Logger.prototype, level).mockImplementation(((...args: unknown[]) => void lines.push(args.map(text).join(' '))) as never);
      restore.push(() => spy.mockRestore());
    }
    for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
      const spy = jest.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(text).join(' ')));
      restore.push(() => spy.mockRestore());
    }
    try {
      await work();
    } finally {
      restore.forEach((undo) => undo());
    }
    return lines.join('\n');
  }

  describe('GET /trips/train-check', () => {
    it('says the check is enabled (the fake client in tests) and needs a login', async () => {
      const a = await user();

      await api(a).get('/trips/train-check').expect(200).expect({ enabled: true });
      await ctx.http().get('/trips/train-check').expect(401);
    });
  });

  describe('PUT /trips/:id/train', () => {
    it('saves train number, name, date and coach on my train trip and answers the trip view; my trips shows it too', async () => {
      const a = await user();
      const tripId = await postTrip(a);

      const res = await putTrain(a, tripId).expect(200);

      expect(res.body).toEqual(expect.objectContaining({ id: tripId, mode: 'TRAIN', status: 'OPEN', train: { number: TRAIN.number, name: expect.any(String), date: day(12), coach: TRAIN.coach } }));
      const mine = await api(a).get('/trips/mine').expect(200);
      expect(mine.body[0].train).toEqual(res.body.train);
      expect(await trainOf(tripId)).toEqual({ trainNumber: TRAIN.number, trainName: res.body.train.name, trainDate: new Date(`${day(12)}T00:00:00Z`), trainCoach: TRAIN.coach });
    });

    it('a trip without a ticket shows train null, in the post answer and in my trips', async () => {
      const a = await user();

      const created = await api(a).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(14), mode: 'TRAIN', lookingFor: 'ANY' }).expect(201);

      expect(created.body.train).toBeNull();
      expect((await api(a).get('/trips/mine').expect(200)).body[0].train).toBeNull();
    });

    it('a second ticket replaces the first', async () => {
      const a = await user();
      const tripId = await ticketed(a);

      await putTrain(a, tripId, pnr(1, 13)).expect(200);

      expect((await trainOf(tripId)).trainDate).toEqual(new Date(`${day(13)}T00:00:00Z`));
    });

    it('a group trip keeps its group counts in the answer', async () => {
      const a = await user();
      const tripId = await postTrip(a);
      await api(a).post(`/trips/${tripId}/group`).expect(204);

      const res = await putTrain(a, tripId).expect(200);

      expect(res.body.group).not.toBeNull();
    });

    it.each([
      ['a PNR that is not found', pnr(8), 400, 'We could not find this PNR. Check the number.'],
      ['a cancelled ticket', pnr(6), 400, 'This ticket is cancelled'],
      ['a journey outside the trip dates', pnr(1, 20), 400, `This ticket is for ${new Date(`${addDays(todayIST(), 20)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}, outside this trip's dates`],
      ['a busy provider', pnr(5), 503, 'Ticket check is busy. Try again later.'],
      ['an unavailable provider', pnr(9), 503, 'Ticket check is not available'],
    ])('%s: stores nothing and leaves the PNR out of the answer', async (_label, number, status, message) => {
      const a = await user();
      const tripId = await postTrip(a);

      const res = await putTrain(a, tripId, number).expect(status);

      expect(res.body.message).toBe(message);
      expect(res.text).not.toContain(number);
      expect(await trainOf(tripId)).toEqual({ trainNumber: null, trainName: null, trainDate: null, trainCoach: null });
    });

    it('a waitlisted ticket saves the train and no coach', async () => {
      const a = await user();
      const tripId = await postTrip(a);

      const res = await putTrain(a, tripId, pnr(7)).expect(200);

      expect(res.body.train).toEqual({ number: TRAIN.number, name: expect.any(String), date: day(12), coach: null });
    });

    it('a failed check keeps the ticket the trip already had', async () => {
      const a = await user();
      const tripId = await ticketed(a);

      await putTrain(a, tripId, pnr(8)).expect(400);

      expect((await trainOf(tripId)).trainCoach).toBe(TRAIN.coach);
    });

    it('answers 400 for a trip that is not a train trip, 400 for a closed trip, 404 for someone else\'s or an unknown trip, 401 without login', async () => {
      const a = await user();
      const b = await user('Bala');
      const bus = await postTrip(a, { mode: 'BUS' });
      const closed = await postTrip(a);
      await api(a).post(`/trips/${closed}/close`).expect(204);
      const mine = await postTrip(a);

      expect((await putTrain(a, bus).expect(400)).body.message).toBe('Only train trips can have a ticket');
      await putTrain(a, closed).expect(400);
      await putTrain(b, mine).expect(404);
      await putTrain(a, '11111111-1111-4111-8111-111111111111').expect(404);
      await ctx.http().put(`/trips/${mine}/train`).send({ pnr: CONFIRMED }).expect(401);
      expect(await trainOf(mine)).toEqual({ trainNumber: null, trainName: null, trainDate: null, trainCoach: null });
    });

    it.each([
      ['nine digits', { pnr: '123456789' }],
      ['eleven digits', { pnr: '12345678901' }],
      ['letters', { pnr: '12345abcde' }],
      ['a number, not a string', { pnr: 1234567890 }],
      ['no pnr', {}],
      ['an extra field', { pnr: CONFIRMED, note: 'zzqq-extra' }],
    ])('answers 400 for %s, and the answer does not repeat the value', async (_label, body) => {
      const a = await user();
      const tripId = await postTrip(a);

      const res = await api(a).put(`/trips/${tripId}/train`).send(body).expect(400);

      for (const value of Object.values(body)) expect(res.text).not.toContain(String(value));
    });

    it('answers 429 for the 6th check of the day, counting failed ones, and then makes no lookup; the limit is per person', async () => {
      const a = await user();
      const b = await user('Bala');
      const tripId = await postTrip(a);
      for (let i = 0; i < 5; i += 1) await putTrain(a, tripId, pnr(8)).expect(400);

      const res = await putTrain(a, tripId, CONFIRMED).expect(429);

      expect(res.body.message).toBe('You can check up to 5 tickets a day');
      expect(await trainOf(tripId)).toEqual({ trainNumber: null, trainName: null, trainDate: null, trainCoach: null });
      await putTrain(b, await postTrip(b)).expect(200);
    });
  });

  describe('DELETE /trips/:id/train', () => {
    it('clears the four columns (a repeat is 204 too), takes the badge off the deck, and answers 404 for someone else\'s trip', async () => {
      const a = await user();
      const b = await user('Bala');
      const tripA = await ticketed(a);
      const tripB = await ticketed(b);
      expect((await deckOf(b, tripB))[0].sameTrain).not.toBeNull();

      await api(b).delete(`/trips/${tripA}/train`).expect(404);
      await api(a).delete(`/trips/${tripA}/train`).expect(204);
      await api(a).delete(`/trips/${tripA}/train`).expect(204);

      expect(await trainOf(tripA)).toEqual({ trainNumber: null, trainName: null, trainDate: null, trainCoach: null });
      expect((await deckOf(b, tripB))[0].sameTrain).toBeNull();
      expect((await api(a).get('/trips/mine').expect(200)).body[0].train).toBeNull();
    });
  });

  describe('the PNR is never stored and never logged', () => {
    it('the table scan can find a number (so a clean scan means something)', async () => {
      const a = await user();
      const tripId = await postTrip(a, { note: 'sentinel 5550001112' });

      expect(await columnsHolding('5550001112')).toEqual(['Trip.note']);
      expect(tripId).toBeDefined();
    });

    it('no column of any table holds a PNR after good and failed checks, a replaced ticket, a removed ticket and a deleted account', async () => {
      const a = await user();
      const b = await user('Bala');
      const tripA = await postTrip(a);
      const tripB = await postTrip(b);
      // Five checks a day each: a has four plus one after removing the ticket, b has five.
      const aNumbers = [pnr(1, 11), pnr(7, 13), pnr(8, 12), pnr(6, 12)];
      const bNumbers = [pnr(1, 14), pnr(5, 12), pnr(9, 12), pnr(1, 25), pnr(1, 12)];
      for (const number of aNumbers) await putTrain(a, tripA, number);
      for (const number of bNumbers) await putTrain(b, tripB, number);
      await api(a).delete(`/trips/${tripA}/train`).expect(204);
      await putTrain(a, tripA, pnr(1, 11)).expect(200);

      for (const number of [...aNumbers, ...bNumbers]) expect(await columnsHolding(number)).toEqual([]);

      await api(b).delete('/me').expect(204);
      for (const number of bNumbers) expect(await columnsHolding(number)).toEqual([]);
    });

    it('the log spy can see a line (so a clean capture means something)', async () => {
      const output = await captureOutput(async () => {
        new Logger('Probe').log('probe-sentinel-4711');
        process.stdout.write('stdout-sentinel-4712\n');
      });

      expect(output).toContain('probe-sentinel-4711');
      expect(output).toContain('stdout-sentinel-4712');
    });

    it('nothing logged or printed holds a PNR, whatever the outcome, and no answer body holds it', async () => {
      const a = await user();
      const tripId = await postTrip(a);
      const numbers = [pnr(1, 11), pnr(7, 12), pnr(8, 12), pnr(6, 12), pnr(5, 12), pnr(9, 12)];
      const bodies: string[] = [];

      const output = await captureOutput(async () => {
        for (const number of numbers) bodies.push((await putTrain(a, tripId, number)).text);
        bodies.push((await api(a).put(`/trips/${tripId}/train`).send({ pnr: '12345abcde' })).text);
      });

      for (const number of [...numbers, '12345abcde']) {
        expect(output).not.toContain(number);
        expect(bodies.join('\n')).not.toContain(number);
      }
    });
  });

  describe('the deck: badge and filter', () => {
    // A and B on train 12951 on day 12; C has no ticket; D is on another train; E is on the same train on another day; F is a group on the same train.
    async function deckWorld() {
      const people = { a: await user('Anita'), b: await user('Bala'), c: await user('Charu'), d: await user('Dev'), e: await user('Esha'), f: await user('Farid') };
      const trips = {
        a: await ticketed(people.a),
        b: await ticketed(people.b),
        c: await postTrip(people.c),
        d: await ticketed(people.d),
        e: await ticketed(people.e),
        f: await ticketed(people.f),
      };
      await ctx.prisma.trip.update({ where: { id: trips.d }, data: { trainNumber: '12952' } });
      await ctx.prisma.trip.update({ where: { id: trips.e }, data: { trainDate: new Date(`${day(13)}T00:00:00Z`) } });
      await api(people.f).post(`/trips/${trips.f}/group`).expect(204);
      return { people, trips };
    }

    it('marks the cards on the same train number and date with {number, name}, and every other card with null', async () => {
      const { people, trips } = await deckWorld();
      const name = (await trainOf(trips.b)).trainName;

      const items = await deckOf(people.a, trips.a);

      const badge = (id: string) => items.find((item) => item.id === id)!.sameTrain;
      expect(items).toHaveLength(5);
      expect(badge(trips.b)).toEqual({ number: TRAIN.number, name });
      expect(badge(trips.f)).toEqual({ number: TRAIN.number, name });
      for (const other of [trips.c, trips.d, trips.e]) expect(badge(other)).toBeNull();
    });

    it('sameTrain=true lists only those cards (a group among them), and paging by cursor keeps the filter', async () => {
      const { people, trips } = await deckWorld();

      const items = await deckOf(people.a, trips.a, '?sameTrain=true');

      expect(items.map((item) => item.id).sort()).toEqual([trips.b, trips.f].sort());
      const next = await deckOf(people.a, trips.a, `?sameTrain=true&after=${items[0].id}`);
      expect(next.map((item) => item.id)).toEqual([items[1].id]);
    });

    it('answers 400 "Add your train ticket first" for sameTrain=true when my trip has no ticket, and 400 for any other value', async () => {
      const { people, trips } = await deckWorld();

      const res = await api(people.c).get(`/trips/${trips.c}/deck?sameTrain=true`).expect(400);
      await api(people.a).get(`/trips/${trips.a}/deck?sameTrain=false`).expect(400);

      expect(res.body.message).toBe('Add your train ticket first');
    });

    it('a card never carries the coach or the train columns, whatever the viewer', async () => {
      const { people, trips } = await deckWorld();

      for (const [who, tripId] of [[people.a, trips.a], [people.c, trips.c]] as const) {
        const text = (await api(who).get(`/trips/${tripId}/deck`).expect(200)).text;
        expect(text).not.toContain('trainCoach');
        expect(text).not.toContain('"coach"');
        expect(text).not.toContain(TRAIN.coach);
        expect(text).not.toContain('trainNumber');
      }
    });

    it('a viewer without a ticket sees no badge even next to a ticketed trip', async () => {
      const { people, trips } = await deckWorld();

      const items = await deckOf(people.c, trips.c);

      expect(items.length).toBeGreaterThan(0);
      for (const item of items) expect(item.sameTrain).toBeNull();
      expect(JSON.stringify(items)).not.toContain(TRAIN.number);
    });

    it('undo of a pass brings the card back with its badge', async () => {
      const { people, trips } = await deckWorld();
      await api(people.a).post(`/trips/${trips.a}/swipes`).send({ targetTripId: trips.b, action: 'PASS' }).expect(201);

      const res = await api(people.a).post(`/trips/${trips.a}/swipes/undo`).expect(200);

      expect(res.body.item.sameTrain).toEqual({ number: TRAIN.number, name: expect.any(String) });
    });
  });

  describe('browse and public browse show no train data', () => {
    it('member browse cards carry sameTrain null and no train number or coach; so does the logged-out list', async () => {
      const a = await user('Anita');
      const b = await user('Bala');
      const c = await user('Charu');
      await ticketed(a);
      await ticketed(b);

      for (const viewer of [a, c]) {
        const res = await api(viewer).get(`/trips/browse?destCityId=${route.destCityId}`).expect(200);
        expect(res.body.items.length).toBeGreaterThan(0);
        for (const item of res.body.items) expect(item.sameTrain).toBeNull();
        for (const forbidden of ['trainCoach', 'trainNumber', TRAIN.number, TRAIN.coach]) expect(res.text).not.toContain(forbidden);
      }
      const open = await ctx.http().get(`/trips/browse/public?destCityId=${route.destCityId}`).expect(200);
      expect(open.body.items.length).toBeGreaterThan(0);
      for (const forbidden of ['train', 'Train', TRAIN.number, TRAIN.coach]) expect(open.text).not.toContain(forbidden);
    });
  });

  describe('GET /requests/:id: the coach of a match on the same train', () => {
    async function matchedPair() {
      const a = await user('Anita');
      const b = await user('Bala');
      const tripA = await ticketed(a);
      const tripB = await ticketed(b);
      await ctx.prisma.trip.update({ where: { id: tripB }, data: { trainCoach: 'C2' } });
      await ctx.settle();
      const requestId = await match(a, tripA, b, tripB);
      return { a, b, tripA, tripB, requestId };
    }

    it('each side sees the train, the date, their own coach and the other\'s', async () => {
      const { a, b, tripA, requestId } = await matchedPair();
      const name = (await trainOf(tripA)).trainName;

      const forA = await api(a).get(`/requests/${requestId}`).expect(200);
      const forB = await api(b).get(`/requests/${requestId}`).expect(200);

      expect(forA.body.sameTrain).toEqual({ number: TRAIN.number, name, date: day(12), myCoach: 'B4', otherCoach: 'C2' });
      expect(forB.body.sameTrain).toEqual({ number: TRAIN.number, name, date: day(12), myCoach: 'C2', otherCoach: 'B4' });
    });

    it('the list route and the trip inside the match do not carry it', async () => {
      const { a, requestId } = await matchedPair();

      const list = await api(a).get('/requests').expect(200);
      const detail = await api(a).get(`/requests/${requestId}`).expect(200);

      expect(list.body[0]).not.toHaveProperty('sameTrain');
      expect(list.text).not.toContain('"B4"');
      expect(detail.body.trip).not.toHaveProperty('trainCoach');
      expect(JSON.stringify(detail.body.trip)).not.toContain('B4');
    });

    it('a waitlisted side has no coach (null) and the other side still sees the train', async () => {
      const a = await user('Anita');
      const b = await user('Bala');
      const tripA = await ticketed(a, pnr(7));
      const tripB = await ticketed(b);
      await ctx.settle();
      const requestId = await match(a, tripA, b, tripB);

      const forB = await api(b).get(`/requests/${requestId}`).expect(200);

      expect(forB.body.sameTrain).toEqual(expect.objectContaining({ myCoach: 'B4', otherCoach: null }));
    });

    it.each([
      ['another train', async (_a: Session, tripB: string) => void (await ctx.prisma.trip.update({ where: { id: tripB }, data: { trainNumber: '12952' } }))],
      ['another day', async (_a: Session, tripB: string) => void (await ctx.prisma.trip.update({ where: { id: tripB }, data: { trainDate: new Date(`${day(13)}T00:00:00Z`) } }))],
      ['no ticket on the other side', async (b: Session, tripB: string) => void (await api(b).delete(`/trips/${tripB}/train`).expect(204))],
    ])('is null for %s', async (_label, change) => {
      const { a, b, tripB, requestId } = await matchedPair();
      await change(b, tripB);

      for (const who of [a, b]) expect((await api(who).get(`/requests/${requestId}`).expect(200)).body.sameTrain).toBeNull();
    });

    it('is null once the match is cancelled, for both sides', async () => {
      const { a, b, requestId } = await matchedPair();

      await api(a).post(`/requests/${requestId}/cancel`).expect((res) => expect(res.status).toBeLessThan(300));

      for (const who of [a, b]) {
        const res = await api(who).get(`/requests/${requestId}`).expect(200);
        expect(res.body.status).toBe('CANCELLED');
        expect(res.body.sameTrain).toBeNull();
      }
    });

    it('is null for a match where nobody has a ticket', async () => {
      const a = await user('Anita');
      const b = await user('Bala');
      const requestId = await match(a, await postTrip(a), b, await postTrip(b));

      expect((await api(a).get(`/requests/${requestId}`).expect(200)).body.sameTrain).toBeNull();
    });
  });

  describe('account deletion', () => {
    it('clears the train columns of every trip of the person, and the other side of the match sees no coach any more', async () => {
      const a = await user('Anita');
      const b = await user('Bala');
      const tripA = await ticketed(a);
      const tripB = await ticketed(b);
      await ctx.settle();
      const requestId = await match(a, tripA, b, tripB);

      await api(a).delete('/me').expect(204);

      expect(await trainOf(tripA)).toEqual({ trainNumber: null, trainName: null, trainDate: null, trainCoach: null });
      expect((await trainOf(tripB)).trainCoach).toBe('B4');
      expect((await api(b).get(`/requests/${requestId}`).expect(200)).body.sameTrain).toBeNull();
    });
  });
});
