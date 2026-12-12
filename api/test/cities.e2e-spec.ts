import { createTestApp, resetDb, TestContext } from './helpers';

describe('GET /cities (e2e)', () => {
  let ctx: TestContext;

  beforeAll(async () => {
    ctx = await createTestApp();
    await resetDb(ctx.prisma);
    await ctx.prisma.city.createMany({
      data: [
        { name: 'Manali', state: 'Himachal Pradesh' },
        { name: 'Mandi', state: 'Himachal Pradesh' },
        { name: 'Mumbai', state: 'Maharashtra' },
        { name: 'Jaipur', state: 'Rajasthan' },
        ...Array.from({ length: 25 }, (_, i) => ({ name: `Zed Town ${String(i).padStart(2, '0')}`, state: 'Goa' })),
      ],
    });
  });
  afterAll(() => ctx.app.close());

  it('needs no login and returns id, name, state', async () => {
    const res = await ctx.http().get('/cities').query({ q: 'jai' }).expect(200);
    expect(res.body).toEqual([{ id: expect.any(Number), name: 'Jaipur', state: 'Rajasthan' }]);
  });

  it('matches by case-insensitive prefix only', async () => {
    const res = await ctx.http().get('/cities').query({ q: 'MANA' }).expect(200);
    expect(res.body.map((c: { name: string }) => c.name)).toEqual(['Manali']);

    const notPrefix = await ctx.http().get('/cities').query({ q: 'ali' }).expect(200);
    expect(notPrefix.body).toEqual([]);
  });

  it('returns several matches ordered by name', async () => {
    const res = await ctx.http().get('/cities').query({ q: 'm' }).expect(200);
    expect(res.body.map((c: { name: string }) => c.name)).toEqual(['Manali', 'Mandi', 'Mumbai']);
  });

  it('returns at most 20 results, also without a query', async () => {
    expect((await ctx.http().get('/cities').query({ q: 'zed' }).expect(200)).body).toHaveLength(20);
    expect((await ctx.http().get('/cities').expect(200)).body).toHaveLength(20);
  });
});
