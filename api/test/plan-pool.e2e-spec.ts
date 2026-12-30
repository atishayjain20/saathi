import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

// A plan write holds one connection for its transaction; with a pool of two, several parallel writes must still finish (no second connection per write).
describe('shared plan under a small connection pool (e2e)', () => {
  const original = process.env.DATABASE_URL;
  let ctx: TestContext;

  beforeAll(async () => {
    process.env.DATABASE_URL = `${original}?connection_limit=2`;
    ctx = await createTestApp();
  });
  afterAll(async () => {
    await ctx.app.close();
    process.env.DATABASE_URL = original;
  });

  it('six parallel writes on one match plan all succeed', async () => {
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    const route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
    const a = await loginVerified(ctx, { gender: 'FEMALE', name: 'Asha' });
    const b = await loginVerified(ctx, { gender: 'MALE', name: 'Bala' });
    const postTrip = async (who: typeof a) =>
      (await ctx.http().post('/trips').set(bearer(who.accessToken)).send({ ...route, dateFrom: addDays(todayIST(), 10), dateTo: addDays(todayIST(), 12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;
    const [tripA, tripB] = [await postTrip(a), await postTrip(b)];
    await ctx.http().post(`/trips/${tripA}/swipes`).set(bearer(a.accessToken)).send({ targetTripId: tripB, action: 'LIKE' }).expect(201);
    const requestId = (await ctx.http().post(`/trips/${tripB}/swipes`).set(bearer(b.accessToken)).send({ targetTripId: tripA, action: 'LIKE' }).expect(201)).body.requestId as string;

    const statuses = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        ctx.http().post(`/requests/${requestId}/plan`).set(bearer((i % 2 ? a : b).accessToken)).send({ kind: 'CHECKLIST', text: `item ${i}` }).then((res) => res.status),
      ),
    );
    expect(statuses).toEqual([201, 201, 201, 201, 201, 201]);
  });
});
