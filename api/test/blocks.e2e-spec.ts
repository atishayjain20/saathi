import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;

describe('blocks (e2e)', () => {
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
  });
  const block = (who: Session, userId: string) => api(who).post('/blocks').send({ userId });
  const deck = (who: Session, tripId: string) => api(who).get(`/trips/${tripId}/deck`);
  const swipe = (who: Session, tripId: string, targetTripId: string) => api(who).post(`/trips/${tripId}/swipes`).send({ targetTripId, action: 'LIKE' });
  const postTrip = (who: Session) =>
    api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201);
  const pair = async () => ({ a: await loginVerified(ctx, { gender: 'FEMALE', name: 'Anita' }), b: await loginVerified(ctx, { gender: 'MALE', name: 'Bala' }) });

  describe('endpoints', () => {
    it('POST /blocks answers 204, is idempotent, and GET /blocks lists it', async () => {
      const { a, b } = await pair();

      await block(a, b.user.id).expect(204);
      await block(a, b.user.id).expect(204);

      const list = await api(a).get('/blocks').expect(200);
      expect(list.body).toEqual([{ userId: b.user.id, name: 'Bala', photoUrl: expect.any(String), createdAt: expect.any(String) }]);
      expect((await api(b).get('/blocks').expect(200)).body).toEqual([]);
      expect(await ctx.prisma.block.count({ where: { blockerId: a.user.id } })).toBe(1);
    });

    it('answers 400 for yourself or a malformed id, 404 for an unknown or deleted user, 401 without login', async () => {
      const { a, b } = await pair();
      await block(a, a.user.id).expect(400);
      await block(a, 'not-a-uuid').expect(400);
      await block(a, '11111111-1111-4111-8111-111111111111').expect(404);
      await ctx.prisma.user.update({ where: { id: b.user.id }, data: { deletedAt: new Date() } });
      await block(a, b.user.id).expect(404);
      await ctx.http().post('/blocks').send({ userId: b.user.id }).expect(401);
      await ctx.http().get('/blocks').expect(401);
    });

    it('DELETE /blocks/:userId answers 204, also when nothing was blocked, and only removes the caller\'s own block', async () => {
      const { a, b } = await pair();
      await block(a, b.user.id).expect(204);
      await block(b, a.user.id).expect(204);

      await api(a).delete(`/blocks/${b.user.id}`).expect(204);
      await api(a).delete(`/blocks/${b.user.id}`).expect(204);

      expect(await ctx.prisma.block.count({ where: { blockerId: a.user.id } })).toBe(0);
      expect(await ctx.prisma.block.count({ where: { blockerId: b.user.id } })).toBe(1);
    });
  });

  describe('effects', () => {
    it('hides trips in the deck in both directions, and shows them again after unblocking', async () => {
      const { a, b } = await pair();
      const tripA = (await postTrip(a)).body.id;
      const tripB = (await postTrip(b)).body.id;
      expect((await deck(a, tripA)).body.items).toHaveLength(1);

      await block(a, b.user.id).expect(204);
      expect((await deck(a, tripA)).body.items).toEqual([]); // the blocker no longer sees the blocked person's trip
      expect((await deck(b, tripB)).body.items).toEqual([]); // and the blocked person does not see hers

      await api(a).delete(`/blocks/${b.user.id}`).expect(204);
      expect((await deck(a, tripA)).body.items).toHaveLength(1);
      expect((await deck(b, tripB)).body.items).toHaveLength(1);
    });

    it('cancels the match between the two, whoever liked last, and keeps other matches', async () => {
      const { a, b } = await pair();
      const c = await loginVerified(ctx, { gender: 'MALE' });
      const tripA = (await postTrip(a)).body.id;
      const tripB = (await postTrip(b)).body.id;
      const tripC = (await postTrip(c)).body.id;
      await swipe(a, tripA, tripB).expect(201);
      const withB = (await swipe(b, tripB, tripA).expect(201)).body.requestId;
      await swipe(a, tripA, tripC).expect(201);
      const elsewhere = (await swipe(c, tripC, tripA).expect(201)).body.requestId;

      await block(a, b.user.id).expect(204);

      const status = async (id: string) => (await ctx.prisma.request.findUniqueOrThrow({ where: { id } })).status;
      expect(await status(withB)).toBe('CANCELLED');
      expect(await status(elsewhere)).toBe('ACCEPTED');
      await api(a).post(`/requests/${withB}/messages`).send({ body: 'hi' }).expect(403);
      await api(b).get(`/requests/${withB}`).expect(404);
    });

    it('stops a blocked user from liking the blocker\'s trip (404)', async () => {
      const { a, b } = await pair();
      const tripA = (await postTrip(a)).body.id;
      const tripB = (await postTrip(b)).body.id;
      await block(a, b.user.id).expect(204);

      await swipe(b, tripB, tripA).expect(404);
    });
  });
});
