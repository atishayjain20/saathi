import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Item = { id: string; kind: string; text: string; done: boolean; assigneeId: string | null; day: number | null; time: string | null; note: string | null };
type Plan = { readOnly: boolean; items: Item[] };

describe('shared plan (e2e)', () => {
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

  // Two people who matched.
  const match = async () => {
    const a = await user('FEMALE', 'Asha');
    const b = await user('MALE', 'Bala');
    const [tripA, tripB] = [await postTrip(a), await postTrip(b)];
    await api(a).post(`/trips/${tripA}/swipes`).send({ targetTripId: tripB, action: 'LIKE' }).expect(201);
    const requestId = (await api(b).post(`/trips/${tripB}/swipes`).send({ targetTripId: tripA, action: 'LIKE' }).expect(201)).body.requestId as string;
    return { a, b, requestId, base: `/requests/${requestId}/plan` };
  };

  // A host with a group trip and two approved members.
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
    return { host, m1, m2, tripId, base: `/groups/${tripId}/plan` };
  };

  const add = (who: Session, base: string, body: object = { kind: 'CHECKLIST', text: 'Book bus' }) => api(who).post(base).send(body);
  const plan = async (who: Session, base: string) => (await api(who).get(base).expect(200)).body as Plan;
  const checklist = (text: string) => ({ kind: 'CHECKLIST', text });
  const entry = (text: string, extra: object = {}) => ({ kind: 'ITINERARY', text, day: 1, ...extra });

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
  const planEvents = (events: { event: string }[]) => events.filter((e) => e.event === 'plan-updated');

  describe('the plan of a match', () => {
    it('both people create, read, edit and delete; the list is oldest first and readOnly is false', async () => {
      const { a, b, base } = await match();
      expect(await plan(a, base)).toEqual({ readOnly: false, items: [] });

      const first = (await add(a, base, checklist('Book bus')).expect(201)).body as Item;
      const second = (await add(b, base, entry('Amer fort', { time: '09:30', note: 'Gate 2' })).expect(201)).body as Item;
      expect(first).toMatchObject({ kind: 'CHECKLIST', text: 'Book bus', done: false, assigneeId: null, day: null, time: null, note: null });
      expect(second).toMatchObject({ kind: 'ITINERARY', text: 'Amer fort', done: false, assigneeId: null, day: 1, time: '09:30', note: 'Gate 2' });
      expect(first).toEqual(expect.objectContaining({ id: expect.any(String), createdAt: expect.any(String), updatedAt: expect.any(String) }));

      await api(b).patch(`${base}/${first.id}`).send({ done: true }).expect(200);
      expect((await plan(a, base)).items.map((item) => [item.id, item.done])).toEqual([[first.id, true], [second.id, false]]);

      await api(a).delete(`${base}/${second.id}`).expect(204);
      expect((await plan(b, base)).items.map((item) => item.id)).toEqual([first.id]);
    });

    it('a stranger gets 404 on all four routes', async () => {
      const { a, base } = await match();
      const stranger = await user('FEMALE', 'Nobody');
      const item = (await add(a, base).expect(201)).body as Item;
      await api(stranger).get(base).expect(404);
      await add(stranger, base).expect(404);
      await api(stranger).patch(`${base}/${item.id}`).send({ done: true }).expect(404);
      await api(stranger).delete(`${base}/${item.id}`).expect(404);
      await api(stranger).get('/requests/00000000-0000-4000-8000-000000000000/plan').expect(404);
      expect(await ctx.prisma.planItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ text: 'Book bus', done: false });
    });

    it('after a cancel the plan is read-only for both people: GET works with readOnly true, writes answer 403', async () => {
      const { a, b, requestId, base } = await match();
      const item = (await add(a, base).expect(201)).body as Item;
      await api(b).post(`/requests/${requestId}/cancel`).expect(204);

      for (const who of [a, b]) {
        expect(await plan(who, base)).toMatchObject({ readOnly: true, items: [{ id: item.id, text: 'Book bus' }] });
        const closed = (res: { body: { message: string } }) => expect(res.body.message).toBe('This plan is read-only because the match ended');
        await add(who, base).expect(403).expect(closed);
        await api(who).patch(`${base}/${item.id}`).send({ done: true }).expect(403).expect(closed);
        await api(who).delete(`${base}/${item.id}`).expect(403).expect(closed);
      }
      expect(await ctx.prisma.planItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ done: false });
    });

    it('a block closes the plan for both people (404), even though the match is then cancelled', async () => {
      const { a, b, base } = await match();
      const item = (await add(a, base).expect(201)).body as Item;
      await api(a).post('/blocks').send({ userId: b.user.id }).expect(204);

      for (const who of [a, b]) {
        await api(who).get(base).expect(404);
        await add(who, base).expect(404);
        await api(who).patch(`${base}/${item.id}`).send({ done: true }).expect(404);
        await api(who).delete(`${base}/${item.id}`).expect(404);
      }
    });

    it('an item id from another plan is a 404 on PATCH and changes nothing on DELETE', async () => {
      const one = await match();
      const two = await match();
      const item = (await add(one.a, one.base).expect(201)).body as Item;
      await api(two.a).patch(`${two.base}/${item.id}`).send({ text: 'hijack' }).expect(404);
      await api(two.a).delete(`${two.base}/${item.id}`).expect(204);
      expect(await ctx.prisma.planItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ text: 'Book bus' });
    });
  });

  describe('the plan of a group', () => {
    it('the host and every member read and write; a stranger and a pending asker get 404', async () => {
      const { host, m1, m2, tripId, base } = await group();
      const item = (await add(m1, base).expect(201)).body as Item;
      for (const who of [host, m1, m2]) expect(await plan(who, base)).toMatchObject({ readOnly: false, items: [{ id: item.id }] });
      await api(m2).patch(`${base}/${item.id}`).send({ done: true }).expect(200);
      await api(host).delete(`${base}/${item.id}`).expect(204);

      const stranger = await user('FEMALE', 'Nobody');
      const pending = await user('FEMALE', 'Pending');
      await api(pending).post(`/trips/${await postTrip(pending)}/join-requests`).send({ targetTripId: tripId }).expect(201);
      for (const who of [stranger, pending]) {
        await api(who).get(base).expect(404);
        await add(who, base).expect(404);
        await api(who).patch(`${base}/${item.id}`).send({ done: true }).expect(404);
        await api(who).delete(`${base}/${item.id}`).expect(404);
      }
    });

    it('a member who left or was removed loses access completely; the others still work', async () => {
      const { host, m1, m2, tripId, base } = await group();
      const item = (await add(host, base).expect(201)).body as Item;
      await api(m1).post(`/groups/${tripId}/leave`).expect(204);
      await api(host).post(`/groups/${tripId}/members/${m2.user.id}/remove`).expect(204);

      for (const who of [m1, m2]) {
        await api(who).get(base).expect(404);
        await add(who, base).expect(404);
        await api(who).patch(`${base}/${item.id}`).send({ done: true }).expect(404);
        await api(who).delete(`${base}/${item.id}`).expect(404);
      }
      await api(host).patch(`${base}/${item.id}`).send({ done: true }).expect(200);
    });

    it('after the host closes the trip the plan is read-only for the host and the members, and still closed to people who left earlier', async () => {
      const { host, m1, m2, tripId, base } = await group();
      const item = (await add(m1, base).expect(201)).body as Item;
      await api(m2).post(`/groups/${tripId}/leave`).expect(204);
      await api(host).post(`/trips/${tripId}/close`).expect(204);

      const closed = (res: { body: { message: string } }) => expect(res.body.message).toBe('This plan is read-only because the group ended');
      for (const who of [host, m1]) {
        expect(await plan(who, base)).toMatchObject({ readOnly: true, items: [{ id: item.id }] });
        await add(who, base).expect(403).expect(closed);
        await api(who).patch(`${base}/${item.id}`).send({ done: true }).expect(403).expect(closed);
        await api(who).delete(`${base}/${item.id}`).expect(403).expect(closed);
      }
      await api(m2).get(base).expect(404);
    });
  });

  describe('limits and validation', () => {
    it('holds at 200 items per plan when creates run in parallel', async () => {
      const { a, b, requestId, base } = await match();
      await ctx.prisma.planItem.createMany({ data: Array.from({ length: 199 }, (_, i) => ({ requestId, kind: 'CHECKLIST' as const, text: `item ${i}`, authorId: a.user.id })) });
      const results = await Promise.all([add(a, base), add(b, base), add(a, base)]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
      expect(results.find((res) => res.status === 409)?.body.message).toBe('This plan is full (200 items)');
      expect(await ctx.prisma.planItem.count({ where: { requestId } })).toBe(200);
    });

    it('holds at 20 entries per day on create (in parallel) and when an entry moves to a full day', async () => {
      const { a, b, requestId, base } = await match();
      await ctx.prisma.planItem.createMany({ data: Array.from({ length: 19 }, (_, i) => ({ requestId, kind: 'ITINERARY' as const, text: `stop ${i}`, day: 3, authorId: a.user.id })) });
      const results = await Promise.all([add(a, base, entry('x', { day: 3 })), add(b, base, entry('y', { day: 3 })), add(a, base, entry('z', { day: 3 }))]);
      expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
      expect(results.find((res) => res.status === 409)?.body.message).toBe('Day 3 is full (20 entries)');

      const other = (await add(a, base, entry('elsewhere', { day: 4 })).expect(201)).body as Item;
      await api(b).patch(`${base}/${other.id}`).send({ day: 3 }).expect(409);
      // Staying on the same day is not a move.
      await api(b).patch(`${base}/${other.id}`).send({ day: 4, text: 'still here' }).expect(200);
      // A checklist item does not count against a day.
      await add(a, base, checklist('anything')).expect(201);
      expect(await ctx.prisma.planItem.count({ where: { requestId, day: 3 } })).toBe(20);
    });

    it('accepts exactly 200 characters and refuses bad input with 400', async () => {
      const { a, base } = await match();
      await add(a, base, checklist('x'.repeat(200))).expect(201);
      await add(a, base, entry('y', { note: 'n'.repeat(200), day: 30, time: '23:59' })).expect(201);

      const bad: [string, object][] = [
        ['empty text', checklist('   ')],
        ['text over 200', checklist('x'.repeat(201))],
        ['note over 200', entry('a', { note: 'n'.repeat(201) })],
        ['bad time', entry('a', { time: '24:00' })],
        ['bad time shape', entry('a', { time: '9:30' })],
        ['day 31', entry('a', { day: 31 })],
        ['day 0', entry('a', { day: 0 })],
        ['no day on an entry', { kind: 'ITINERARY', text: 'a' }],
        ['unknown kind', { kind: 'OTHER', text: 'a' }],
        ['unknown field', { ...checklist('a'), colour: 'red' }],
        ['day on a checklist item', { ...checklist('a'), day: 2 }],
        ['time on a checklist item', { ...checklist('a'), time: '10:00' }],
        ['note on a checklist item', { ...checklist('a'), note: 'hi' }],
        ['done on an entry', entry('a', { done: true })],
        ['assignee on an entry', entry('a', { assigneeId: a.user.id })],
      ];
      for (const [name, body] of bad) {
        await add(a, base, body).expect(400).catch((error: Error) => {
          throw new Error(`${name}: ${error.message}`);
        });
      }
      expect(await ctx.prisma.planItem.count()).toBe(2);
    });

    it('accepts only a current participant as assignee, and reads an assignee who left as null', async () => {
      const { host, m1, m2, tripId, base } = await group();
      const outsider = await user('FEMALE', 'Out');
      const wrong = (res: { body: { message: string } }) => expect(res.body.message).toBe('Choose someone in this chat');
      await add(host, base, { ...checklist('Tickets'), assigneeId: outsider.user.id }).expect(400).expect(wrong);

      const item = (await add(host, base, { ...checklist('Tickets'), assigneeId: m1.user.id }).expect(201)).body as Item;
      await api(host).patch(`${base}/${item.id}`).send({ assigneeId: outsider.user.id }).expect(400).expect(wrong);
      expect(item.assigneeId).toBe(m1.user.id);
      expect((await plan(m2, base)).items[0].assigneeId).toBe(m1.user.id);

      await api(m1).post(`/groups/${tripId}/leave`).expect(204);
      expect((await plan(m2, base)).items[0].assigneeId).toBeNull();
      // The row still holds the id, so the write path is the only filter that has to stay correct.
      expect(await ctx.prisma.planItem.findUniqueOrThrow({ where: { id: item.id } })).toMatchObject({ assigneeId: m1.user.id });
    });
  });

  describe('changing an item', () => {
    it('PATCH changes only the fields sent: two people changing different fields keep both, the same field is last write wins', async () => {
      const { a, b, base } = await match();
      const item = (await add(a, base, { ...checklist('Book bus'), assigneeId: b.user.id }).expect(201)).body as Item;

      await Promise.all([api(a).patch(`${base}/${item.id}`).send({ done: true }).expect(200), api(b).patch(`${base}/${item.id}`).send({ text: 'Book night bus' }).expect(200)]);
      expect((await plan(a, base)).items[0]).toMatchObject({ text: 'Book night bus', done: true, assigneeId: b.user.id });

      await api(a).patch(`${base}/${item.id}`).send({ text: 'first' }).expect(200);
      await api(b).patch(`${base}/${item.id}`).send({ text: 'second' }).expect(200);
      expect((await plan(a, base)).items[0]).toMatchObject({ text: 'second', done: true });

      // null clears an optional field; a missing field stays.
      await api(a).patch(`${base}/${item.id}`).send({ assigneeId: null }).expect(200);
      expect((await plan(a, base)).items[0]).toMatchObject({ text: 'second', done: true, assigneeId: null });
      await api(a).patch(`${base}/${item.id}`).send({ text: null }).expect(400);
      await api(a).patch(`${base}/${item.id}`).send({ done: null }).expect(400);
    });

    it('PATCH of an entry changes time, note and day on their own; null and an empty note clear', async () => {
      const { a, b, base } = await match();
      const item = (await add(a, base, entry('Amer fort', { time: '09:30', note: 'Gate 2', day: 2 })).expect(201)).body as Item;

      await api(b).patch(`${base}/${item.id}`).send({ time: '10:15' }).expect(200);
      expect((await plan(a, base)).items[0]).toMatchObject({ text: 'Amer fort', time: '10:15', note: 'Gate 2', day: 2 });
      await api(b).patch(`${base}/${item.id}`).send({ day: 5 }).expect(200);
      expect((await plan(a, base)).items[0]).toMatchObject({ time: '10:15', note: 'Gate 2', day: 5 });
      await api(b).patch(`${base}/${item.id}`).send({ note: '   ' }).expect(200);
      await api(b).patch(`${base}/${item.id}`).send({ time: null }).expect(200);
      expect((await plan(a, base)).items[0]).toMatchObject({ time: null, note: null, day: 5, text: 'Amer fort' });

      await api(b).patch(`${base}/${item.id}`).send({ done: true }).expect(400);
      await api(b).patch(`${base}/${item.id}`).send({ assigneeId: a.user.id }).expect(400);
      await api(b).patch(`${base}/${item.id}`).send({ day: 31 }).expect(400);
      await api(b).patch(`${base}/${item.id}`).send({ kind: 'CHECKLIST' }).expect(400);
      const checkItem = (await add(a, base).expect(201)).body as Item;
      await api(a).patch(`${base}/${checkItem.id}`).send({ day: 2 }).expect(400);
    });

    it('editing a deleted item is 404 "This item was deleted"; deleting twice is 204', async () => {
      const { a, b, base } = await match();
      const item = (await add(a, base).expect(201)).body as Item;
      await api(a).delete(`${base}/${item.id}`).expect(204);
      await api(b).patch(`${base}/${item.id}`).send({ done: true }).expect(404).expect((res) => expect(res.body.message).toBe('This item was deleted'));
      await api(b).delete(`${base}/${item.id}`).expect(204);
    });
  });

  describe('realtime and side effects', () => {
    it('every write sends plan-updated to both people of a match, the writer included, and to nobody else', async () => {
      const { a, b, requestId, base } = await match();
      const stranger = await user('FEMALE', 'Nobody');
      const [toA, toB, toStranger] = [await connect(a), await connect(b), await connect(stranger)];

      const item = (await add(a, base).expect(201)).body as Item;
      await api(b).patch(`${base}/${item.id}`).send({ done: true }).expect(200);
      await api(a).delete(`${base}/${item.id}`).expect(204);
      await settle();

      const expected = [1, 2, 3].map(() => ({ event: 'plan-updated', payload: { requestId, tripId: null } }));
      expect(planEvents(toA)).toEqual(expected);
      expect(planEvents(toB)).toEqual(expected);
      expect(toStranger).toEqual([]);
    });

    it('a failed write and a read send nothing', async () => {
      const { a, b, base } = await match();
      const toB = await connect(b);
      await add(a, base, checklist('')).expect(400);
      await api(a).patch(`${base}/00000000-0000-4000-8000-000000000000`).send({ done: true }).expect(404);
      await plan(a, base);
      await settle();
      expect(toB).toEqual([]);
    });

    it('in a group, plan-updated reaches every current member and not a removed one', async () => {
      const { host, m1, m2, tripId, base } = await group();
      await api(host).post(`/groups/${tripId}/members/${m2.user.id}/remove`).expect(204);
      const [toHost, toM1, toM2] = [await connect(host), await connect(m1), await connect(m2)];

      await add(m1, base).expect(201);
      await settle();

      const expected = [{ event: 'plan-updated', payload: { requestId: null, tripId } }];
      expect(planEvents(toHost)).toEqual(expected);
      expect(planEvents(toM1)).toEqual(expected);
      expect(planEvents(toM2)).toEqual([]);
    });

    it('sends no push, no chat message and no notification, in a match or a group', async () => {
      const { a, b, base } = await match();
      const g = await group();
      const counts = async () => [await ctx.prisma.message.count(), await ctx.prisma.groupMessage.count(), await ctx.prisma.notification.count()];
      const before = await counts();
      ctx.pushes.length = 0;

      for (const [who, other, path] of [[a, b, base], [g.m1, g.m2, g.base]] as const) {
        const item = (await add(who, path, { ...checklist('Tickets'), assigneeId: other.user.id }).expect(201)).body as Item;
        await api(other).patch(`${path}/${item.id}`).send({ done: true }).expect(200);
        await api(who).delete(`${path}/${item.id}`).expect(204);
      }
      await settle();

      expect(ctx.pushes).toEqual([]);
      expect(await counts()).toEqual(before);
    });

    it('works in a demo match without any bot reply', async () => {
      const real = await user('FEMALE', 'Real');
      const demo = await ctx.prisma.user.create({ data: { phone: '+915000000001', name: 'Demo Dev', gender: 'MALE', dob: new Date('1995-01-01T00:00:00Z'), verificationStatus: 'APPROVED' } });
      const demoTrip = await ctx.prisma.trip.create({
        data: { ownerId: demo.id, ...route, dateFrom: new Date(`${day(10)}T00:00:00Z`), dateTo: new Date(`${day(12)}T00:00:00Z`), mode: 'BUS', lookingFor: 'ANY' },
      });
      const request = await ctx.prisma.request.create({ data: { tripId: demoTrip.id, fromUserId: real.user.id, toUserId: demo.id } });

      await add(real, `/requests/${request.id}/plan`).expect(201);
      await settle();
      expect(await plan(real, `/requests/${request.id}/plan`)).toMatchObject({ items: [{ text: 'Book bus' }] });
      expect(await ctx.prisma.message.count()).toBe(0);
    });
  });

  describe('account deletion', () => {
    it('deletes only the rows whose text the person wrote, keeps the rest, and reads their assignments as null', async () => {
      const { a, b, base } = await match();
      const mine = (await add(a, base, checklist('written by a')).expect(201)).body as Item;
      const theirs = (await add(b, base, { ...checklist('written by b'), assigneeId: a.user.id }).expect(201)).body as Item;
      const noted = (await add(b, base, entry('b entry')).expect(201)).body as Item;
      const timed = (await add(b, base, entry('b timed entry')).expect(201)).body as Item;
      const reworded = (await add(b, base, checklist('b first words')).expect(201)).body as Item;
      // a ticks b's row, adds a note to one entry, sets the time of another and rewrites the text of a third:
      // only the rewrite makes a the author.
      await api(a).patch(`${base}/${theirs.id}`).send({ done: true }).expect(200);
      await api(a).patch(`${base}/${noted.id}`).send({ note: 'a edited' }).expect(200);
      await api(a).patch(`${base}/${timed.id}`).send({ time: '10:00' }).expect(200);
      await api(a).patch(`${base}/${reworded.id}`).send({ text: 'a rewrote this' }).expect(200);
      const assignedToA = (await add(b, base, { ...checklist('for a'), assigneeId: a.user.id }).expect(201)).body as Item;

      await api(a).delete('/me').expect(204);

      expect(await ctx.prisma.planItem.findUnique({ where: { id: mine.id } })).toBeNull();
      expect(await ctx.prisma.planItem.findUnique({ where: { id: reworded.id } })).toBeNull();
      // b's match is cancelled, so b still reads the plan, read-only.
      expect(await plan(b, base)).toMatchObject({
        readOnly: true,
        items: [
          { id: theirs.id, text: 'written by b', done: true, assigneeId: null },
          { id: noted.id, note: 'a edited' },
          { id: timed.id, time: '10:00' },
          { id: assignedToA.id, assigneeId: null },
        ],
      });
    });
  });
});
