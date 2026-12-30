import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Expense = { id: string; payerId: string; description: string; amountPaise: number; sharerIds: string[] };
type Suggestion = { fromUserId: string; toUserId: string; amountPaise: number };
type Kharcha = {
  ended: boolean;
  people: { id: string; name: string | null; deleted: boolean; current: boolean }[];
  expenses: Expense[];
  settlements: { id: string; fromUserId: string; toUserId: string; amountPaise: number; createdById: string }[];
  balances: { userId: string; netPaise: number }[];
  suggestions: Suggestion[];
};

const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';

describe('Kharcha (e2e)', () => {
  let ctx: TestContext;
  let baseUrl: string;
  let route: { sourceCityId: number; destCityId: number };
  const open: Socket[] = [];
  const day = (offset: number) => addDays(todayIST(), offset);

  beforeAll(async () => {
    ctx = await createTestApp();
    await ctx.app.listen(0);
    baseUrl = `http://127.0.0.1:${(ctx.app.getHttpServer().address() as AddressInfo).port}`;
  });
  afterEach(() => open.splice(0).forEach((socket) => socket.close()));
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    await resetDb(ctx.prisma);
    const make = (name: string) => ctx.prisma.city.create({ data: { name, state: 'X' } }).then((c) => c.id);
    route = { sourceCityId: await make('Jaipur'), destCityId: await make('Manali') };
    ctx.pushes.length = 0;
  });

  const api = (who: { accessToken: string }) => ({
    get: (path: string) => ctx.http().get(path).set(bearer(who.accessToken)),
    post: (path: string) => ctx.http().post(path).set(bearer(who.accessToken)),
    patch: (path: string) => ctx.http().patch(path).set(bearer(who.accessToken)),
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const user = (gender: 'MALE' | 'FEMALE' = 'FEMALE', name = 'Asha') => loginVerified(ctx, { gender, name });
  const postTrip = async (who: Session) =>
    (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id as string;

  const match = async () => {
    const a = await user('FEMALE', 'Asha');
    const b = await user('MALE', 'Bala');
    const [tripA, tripB] = [await postTrip(a), await postTrip(b)];
    await api(a).post(`/trips/${tripA}/swipes`).send({ targetTripId: tripB, action: 'LIKE' }).expect(201);
    const requestId = (await api(b).post(`/trips/${tripB}/swipes`).send({ targetTripId: tripA, action: 'LIKE' }).expect(201)).body.requestId as string;
    return { a, b, requestId, base: `/requests/${requestId}/kharcha` };
  };

  const group = async () => {
    const host = await user('FEMALE', 'Hema');
    const tripId = await postTrip(host);
    await api(host).post(`/trips/${tripId}/group`).expect(204);
    const join = async (gender: 'MALE' | 'FEMALE', name: string) => {
      const who = await user(gender, name);
      await api(who).post(`/trips/${await postTrip(who)}/join-requests`).send({ targetTripId: tripId }).expect(201);
      await api(host).post(`/groups/${tripId}/requests/${who.user.id}/approve`).expect(204);
      return who;
    };
    const m1 = await join('FEMALE', 'Mira');
    const m2 = await join('MALE', 'Manu');
    return { host, m1, m2, tripId, base: `/groups/${tripId}/kharcha` };
  };

  const state = async (who: Session, base: string) => (await api(who).get(base).expect(200)).body as Kharcha;
  const net = (k: Kharcha, who: Session) => k.balances.find((entry) => entry.userId === who.user.id)?.netPaise;
  const expense = (who: Session, base: string, sharers: Session[], extra: object = {}) =>
    api(who)
      .post(`${base}/expenses`)
      .send({ description: 'Taxi', amountPaise: 100000, sharerIds: sharers.map((s) => s.user.id), ...extra });
  const pay = (who: Session, base: string, s: Suggestion) => api(who).post(`${base}/settlements`).send(s);

  const connect = async (who: Session) => {
    const socket = io(`${baseUrl}/chat`, { auth: { token: who.accessToken }, transports: ['websocket'], reconnection: false });
    open.push(socket);
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });
    const events: { event: string; payload: unknown }[] = [];
    socket.onAny((event, payload) => events.push({ event, payload }));
    return events;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
  const kharchaEvents = (events: { event: string }[]) => events.filter((e) => e.event === 'kharcha-updated');

  describe('balances', () => {
    it('one expense: B owes A ₹500, and the list shows who, what and how many ways', async () => {
      const { a, b, base } = await match();
      expect(await state(a, base)).toMatchObject({ ended: false, expenses: [], settlements: [], balances: [], suggestions: [] });

      await expense(a, base, [a, b]).expect(201);

      const k = await state(b, base);
      expect(k.suggestions).toEqual([{ fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }]);
      expect([net(k, a), net(k, b)]).toEqual([50000, -50000]);
      expect(k.expenses).toMatchObject([{ payerId: a.user.id, description: 'Taxi', amountPaise: 100000 }]);
      expect(k.people).toEqual(
        expect.arrayContaining([
          { id: a.user.id, name: 'Asha', deleted: false, current: true },
          { id: b.user.id, name: 'Bala', deleted: false, current: true },
        ]),
      );
    });

    it('the payer can leave themself out of the split', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [b], { amountPaise: 30000 }).expect(201);
      expect(await state(a, base)).toMatchObject({ suggestions: [{ fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 30000 }] });
    });

    it('a group splits among the chosen members; the expenses list is newest first', async () => {
      const { host, m1, m2, base } = await group();
      await expense(host, base, [host, m1, m2], { description: 'first', amountPaise: 10000 }).expect(201);
      await expense(m1, base, [m1, m2], { description: 'second', amountPaise: 5000 }).expect(201);
      const k = await state(m2, base);
      expect(k.expenses.map((e) => e.description)).toEqual(['second', 'first']);
      expect(k.balances.reduce((sum, entry) => sum + entry.netPaise, 0)).toBe(0);
    });
  });

  describe('access', () => {
    it('a stranger and a pending asker get 404 on every route', async () => {
      const { a, b, base } = await match();
      const g = await group();
      const stranger = await user('FEMALE', 'Nobody');
      const pending = await user('FEMALE', 'Pending');
      await api(pending).post(`/trips/${await postTrip(pending)}/join-requests`).send({ targetTripId: g.tripId }).expect(201);
      const added = (await expense(a, base, [a, b]).expect(201)).body as Expense;
      await pay(b, base, { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }).expect(201);
      const settlementId = (await state(a, base)).settlements[0].id;

      for (const [who, path] of [[stranger, base], [stranger, g.base], [pending, g.base]] as const) {
        await api(who).get(path).expect(404);
        await api(who).post(`${path}/expenses`).send({ description: 'x', amountPaise: 100, sharerIds: [who.user.id] }).expect(404);
        await api(who).patch(`${path}/expenses/${added.id}`).send({ description: 'x' }).expect(404);
        await api(who).delete(`${path}/expenses/${added.id}`).expect(404);
        await api(who).post(`${path}/settlements`).send({ fromUserId: a.user.id, toUserId: b.user.id, amountPaise: 1 }).expect(404);
        await api(who).delete(`${path}/settlements/${settlementId}`).expect(404);
      }
      await api(stranger).get(`/requests/${NO_SUCH_ID}/kharcha`).expect(404);
      expect(await ctx.prisma.expense.count()).toBe(1);
      expect(await ctx.prisma.settlement.count()).toBe(1);
    });

    it('a block in a match closes Kharcha for both people (404)', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b]).expect(201);
      await api(a).post('/blocks').send({ userId: b.user.id }).expect(204);
      for (const who of [a, b]) {
        await api(who).get(base).expect(404);
        await expense(who, base, [a, b]).expect(404);
      }
    });
  });

  describe('editing and deleting expenses', () => {
    it('only the payer can PATCH or DELETE; a deleted expense is 404 on PATCH and 204 on a second DELETE', async () => {
      const { a, b, base } = await match();
      const added = (await expense(a, base, [a, b]).expect(201)).body as Expense;

      await api(b).patch(`${base}/expenses/${added.id}`).send({ description: 'mine now' }).expect(403).expect((res) => expect(res.body.message).toBe('Only the person who added this expense can change it'));
      await api(b).delete(`${base}/expenses/${added.id}`).expect(403);

      const updated = (await api(a).patch(`${base}/expenses/${added.id}`).send({ amountPaise: 20000, sharerIds: [b.user.id] }).expect(200)).body as Expense;
      expect(updated).toMatchObject({ description: 'Taxi', amountPaise: 20000, sharerIds: [b.user.id] });

      await api(a).delete(`${base}/expenses/${added.id}`).expect(204);
      await api(a).patch(`${base}/expenses/${added.id}`).send({ description: 'x' }).expect(404).expect((res) => expect(res.body.message).toBe('This expense was deleted'));
      await api(a).delete(`${base}/expenses/${added.id}`).expect(204);
      await api(b).delete(`${base}/expenses/${added.id}`).expect(204);
    });

    it('an expense id from another Kharcha is 404 on PATCH and changes nothing on DELETE', async () => {
      const one = await match();
      const two = await match();
      const added = (await expense(one.a, one.base, [one.a, one.b]).expect(201)).body as Expense;
      await api(two.a).patch(`${two.base}/expenses/${added.id}`).send({ description: 'hijack' }).expect(404);
      await api(two.a).delete(`${two.base}/expenses/${added.id}`).expect(204);
      expect(await ctx.prisma.expense.findUniqueOrThrow({ where: { id: added.id } })).toMatchObject({ description: 'Taxi' });
    });
  });

  describe('validation and limits', () => {
    it('accepts exactly 80 characters and the largest amount; refuses bad input with 400', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b], { description: 'd'.repeat(80), amountPaise: 10000000 }).expect(201);
      await expense(a, base, [a, b], { description: '  padded  ', amountPaise: 1 }).expect(201);

      const outsider = await user('FEMALE', 'Out');
      const bad: [string, object][] = [
        ['amount 0', { amountPaise: 0 }],
        ['negative amount', { amountPaise: -5 }],
        ['decimal amount', { amountPaise: 10.5 }],
        ['amount above the limit', { amountPaise: 10000001 }],
        ['description of 81', { description: 'd'.repeat(81) }],
        ['empty description', { description: '   ' }],
        ['no sharers', { sharerIds: [] }],
        ['duplicate sharers', { sharerIds: [a.user.id, a.user.id] }],
        ['not a uuid', { sharerIds: ['abc'] }],
        ['someone outside the chat', { sharerIds: [a.user.id, outsider.user.id] }],
        ['unknown field', { colour: 'red' }],
      ];
      for (const [name, extra] of bad) {
        await expense(a, base, [a, b], extra).expect(400).catch((error: Error) => {
          throw new Error(`${name}: ${error.message}`);
        });
      }
      await expense(a, base, [a, outsider]).expect(400).expect((res) => expect(res.body.message).toBe('Choose people in this chat'));
      expect(await ctx.prisma.expense.count()).toBe(2);
    });

    it('PATCH accepts a sharer who left, but not a new one who is outside', async () => {
      const { host, m1, m2, tripId, base } = await group();
      const added = (await expense(host, base, [host, m1, m2]).expect(201)).body as Expense;
      await api(m2).post(`/groups/${tripId}/leave`).expect(204);

      await api(host).patch(`${base}/expenses/${added.id}`).send({ description: 'renamed' }).expect(200);
      await api(host).patch(`${base}/expenses/${added.id}`).send({ sharerIds: [host.user.id, m1.user.id, m2.user.id] }).expect(200);
      await api(host).patch(`${base}/expenses/${added.id}`).send({ sharerIds: [host.user.id, NO_SUCH_ID] }).expect(400);
    });

    it('holds at 200 expenses when creates run in parallel', async () => {
      const { a, b, requestId, base } = await match();
      await ctx.prisma.expense.createMany({
        data: Array.from({ length: 199 }, () => ({ requestId, payerId: a.user.id, description: 'x', amountPaise: 100, sharerIds: [a.user.id] })),
      });
      const results = await Promise.all([expense(a, base, [a]), expense(b, base, [b]), expense(a, base, [a, b])]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
      expect(results.find((res) => res.status === 409)?.body.message).toBe('Kharcha is full (200 expenses)');
      expect(await ctx.prisma.expense.count({ where: { requestId } })).toBe(200);
    });

    it('the database refuses an amount, a description or a sharer list that breaks a CHECK', async () => {
      const { a, requestId } = await match();
      const row = { requestId, payerId: a.user.id, description: 'x', amountPaise: 100, sharerIds: [a.user.id] };
      for (const bad of [{ amountPaise: 0 }, { amountPaise: 10000001 }, { description: 'd'.repeat(81) }, { sharerIds: [] }, { sharerIds: Array(7).fill(a.user.id) }, { requestId: null }]) {
        await expect(ctx.prisma.expense.create({ data: { ...row, ...bad } })).rejects.toThrow();
      }
    });
  });

  describe('settlements', () => {
    it('either of the two people can mark the suggested payment; it clears the balance, and only the marker can undo it', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b]).expect(201);
      const suggestion = { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 };

      await pay(a, base, suggestion).expect(201);
      const k = await state(b, base);
      expect(k).toMatchObject({ suggestions: [], settlements: [{ ...suggestion, createdById: a.user.id }] });
      expect([net(k, a), net(k, b)]).toEqual([0, 0]);

      await api(b).delete(`${base}/settlements/${k.settlements[0].id}`).expect(403);
      await api(a).delete(`${base}/settlements/${k.settlements[0].id}`).expect(204);
      await api(a).delete(`${base}/settlements/${k.settlements[0].id}`).expect(204);
      expect((await state(a, base)).suggestions).toEqual([suggestion]);
    });

    it('a third member gets 403, a wrong amount or direction gets 409', async () => {
      const { host, m1, m2, base } = await group();
      await expense(m1, base, [host, m1, m2], { amountPaise: 90000 }).expect(201);
      const toM1 = (who: Session) => ({ fromUserId: who.user.id, toUserId: m1.user.id, amountPaise: 30000 });

      await pay(m2, base, toM1(host)).expect(403).expect((res) => expect(res.body.message).toBe('Only the two people in this payment can mark it paid'));
      for (const wrong of [{ ...toM1(host), amountPaise: 29999 }, { ...toM1(host), amountPaise: 1 }, { fromUserId: m1.user.id, toUserId: host.user.id, amountPaise: 30000 }]) {
        await pay(host, base, wrong).expect(409).expect((res) => expect(res.body.message).toBe('Balances changed. Refresh and try again.'));
      }
      await pay(host, base, toM1(host)).expect(201);
      expect(await ctx.prisma.settlement.count()).toBe(1);
    });

    it('two marks of the same payment at once give one 201 and one 409', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b]).expect(201);
      const suggestion = { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 };
      const results = await Promise.all([pay(a, base, suggestion), pay(b, base, suggestion)]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 409]);
      expect(await ctx.prisma.settlement.count()).toBe(1);
    });

    it('holds at 200 settlements', async () => {
      const { a, b, requestId, base } = await match();
      await expense(a, base, [a, b]).expect(201);
      await ctx.prisma.settlement.createMany({
        data: Array.from({ length: 200 }, () => ({ requestId, fromUserId: a.user.id, toUserId: b.user.id, amountPaise: 1, createdById: a.user.id })),
      });
      const suggestion = (await state(a, base)).suggestions[0];
      await pay(a, base, suggestion).expect(409).expect((res) => expect(res.body.message).toBe('Kharcha is full (200 payments)'));
    });
  });

  describe('after the match or group ended', () => {
    it('after a cancel expense writes answer 403 but marking Paid and Undo still work for both people', async () => {
      const { a, b, requestId, base } = await match();
      const added = (await expense(a, base, [a, b]).expect(201)).body as Expense;
      await api(b).post(`/requests/${requestId}/cancel`).expect(204);

      expect((await state(a, base)).ended).toBe(true);
      const closed = (res: { body: { message: string } }) => expect(res.body.message).toBe("Expenses can't change because the match ended");
      for (const who of [a, b]) {
        await expense(who, base, [a, b]).expect(403).expect(closed);
        await api(who).patch(`${base}/expenses/${added.id}`).send({ description: 'x' }).expect(403).expect(closed);
        await api(who).delete(`${base}/expenses/${added.id}`).expect(403).expect(closed);
      }

      await pay(b, base, { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }).expect(201);
      const k = await state(a, base);
      expect(k.suggestions).toEqual([]);
      await api(b).delete(`${base}/settlements/${k.settlements[0].id}`).expect(204);
      expect((await state(a, base)).suggestions).toHaveLength(1);
    });

    it('after the host closes a group the same holds, and a member who left earlier still gets 404', async () => {
      const { host, m1, m2, tripId, base } = await group();
      await expense(m1, base, [host, m1], { amountPaise: 20000 }).expect(201);
      await api(m2).post(`/groups/${tripId}/leave`).expect(204);
      await api(host).post(`/trips/${tripId}/close`).expect(204);

      expect((await state(m1, base)).ended).toBe(true);
      await expense(host, base, [host]).expect(403).expect((res) => expect(res.body.message).toBe("Expenses can't change because the group ended"));
      await pay(host, base, { fromUserId: host.user.id, toUserId: m1.user.id, amountPaise: 10000 }).expect(201);
      await api(m2).get(base).expect(404);
      await pay(m2, base, { fromUserId: m2.user.id, toUserId: m1.user.id, amountPaise: 1 }).expect(404);
    });
  });

  describe('people who leave or delete their account', () => {
    it('a member who left keeps their rows and balance, another member can mark Paid against them, and they get 404', async () => {
      const { host, m1, m2, tripId, base } = await group();
      await expense(m1, base, [host, m1, m2], { amountPaise: 90000 }).expect(201);
      const before = await state(host, base);

      await api(m1).post(`/groups/${tripId}/leave`).expect(204);

      const after = await state(host, base);
      expect(after.balances).toEqual(before.balances);
      expect(after.suggestions).toEqual(before.suggestions);
      expect(after.people.find((p) => p.id === m1.user.id)).toMatchObject({ name: 'Mira', deleted: false, current: false });
      await api(m1).get(base).expect(404);

      await pay(host, base, { fromUserId: host.user.id, toUserId: m1.user.id, amountPaise: 30000 }).expect(201);
      expect(net(await state(m2, base), m1)).toBe(30000);
    });

    it('deleting an account blanks the description and leaves every balance unchanged; the person shows as deleted', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b], { description: 'Hotel in Manali' }).expect(201);
      const before = await state(b, base);

      await api(a).delete('/me').expect(204);

      const after = await state(b, base);
      expect(after.balances).toEqual(before.balances);
      expect(after.expenses).toMatchObject([{ payerId: a.user.id, description: '', amountPaise: 100000 }]);
      expect(after.people.find((p) => p.id === a.user.id)).toMatchObject({ name: null, deleted: true, current: false });
      expect(await ctx.prisma.expense.count()).toBe(1);
    });
  });

  describe('removing a user for good', () => {
    // Real accounts are only soft-deleted; the demo-profile removal script hard-deletes demo users, and it must not be blocked by their ledger rows.
    it('hard-deleting a user who paid an expense and marked a payment succeeds and removes those rows', async () => {
      const { a, b, base } = await match();
      await expense(a, base, [a, b]).expect(201);
      await pay(b, base, { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }).expect(201);

      await ctx.prisma.user.delete({ where: { id: a.user.id } });

      expect(await ctx.prisma.expense.count()).toBe(0);
      expect(await ctx.prisma.settlement.count()).toBe(0);
    });
  });

  describe('realtime and side effects', () => {
    it('every write sends kharcha-updated to both people of a match and to nobody else', async () => {
      const { a, b, requestId, base } = await match();
      const stranger = await user('FEMALE', 'Nobody');
      const [toA, toB, toStranger] = [await connect(a), await connect(b), await connect(stranger)];

      const added = (await expense(a, base, [a, b]).expect(201)).body as Expense;
      await api(a).patch(`${base}/expenses/${added.id}`).send({ description: 'Cab' }).expect(200);
      await pay(b, base, { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }).expect(201);
      await api(a).delete(`${base}/expenses/${added.id}`).expect(204);
      await settle();

      const expected = [1, 2, 3, 4].map(() => ({ event: 'kharcha-updated', payload: { requestId, tripId: null } }));
      expect(kharchaEvents(toA)).toEqual(expected);
      expect(kharchaEvents(toB)).toEqual(expected);
      expect(toStranger).toEqual([]);
    });

    it('a failed write and a read send nothing; in a group the event reaches current members only', async () => {
      const { a, b, base } = await match();
      const toB = await connect(b);
      await expense(a, base, [a], { amountPaise: 0 }).expect(400);
      await api(a).patch(`${base}/expenses/${NO_SUCH_ID}`).send({ description: 'x' }).expect(404);
      await pay(a, base, { fromUserId: a.user.id, toUserId: b.user.id, amountPaise: 5 }).expect(409);
      await state(a, base);
      await settle();
      expect(toB).toEqual([]);

      const { host, m1, m2, tripId, base: groupBase } = await group();
      await api(host).post(`/groups/${tripId}/members/${m2.user.id}/remove`).expect(204);
      const [toHost, toM1, toM2] = [await connect(host), await connect(m1), await connect(m2)];
      await expense(m1, groupBase, [m1, host]).expect(201);
      await settle();
      const expected = [{ event: 'kharcha-updated', payload: { requestId: null, tripId } }];
      expect(kharchaEvents(toHost)).toEqual(expected);
      expect(kharchaEvents(toM1)).toEqual(expected);
      expect(kharchaEvents(toM2)).toEqual([]);
    });

    it('sends no push, no chat message and no notification', async () => {
      const { a, b, base } = await match();
      const counts = async () => [await ctx.prisma.message.count(), await ctx.prisma.groupMessage.count(), await ctx.prisma.notification.count()];
      const before = await counts();
      ctx.pushes.length = 0;

      await expense(a, base, [a, b]).expect(201);
      await pay(b, base, { fromUserId: b.user.id, toUserId: a.user.id, amountPaise: 50000 }).expect(201);
      await settle();

      expect(ctx.pushes).toEqual([]);
      expect(await counts()).toEqual(before);
    });
  });
});
