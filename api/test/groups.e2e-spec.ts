import { AddressInfo } from 'node:net';
import { io, Socket } from 'socket.io-client';
import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, loginAsAdmin, loginVerified, loginWithCompleteProfile, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Gender = 'MALE' | 'FEMALE' | 'OTHER';

describe('group trips (e2e)', () => {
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
    delete: (path: string) => ctx.http().delete(path).set(bearer(who.accessToken)),
  });
  const user = (gender: Gender = 'FEMALE', name = 'Asha') => loginVerified(ctx, { gender, name });
  const postTrip = async (who: Session, overrides = {}) =>
    (await api(who).post('/trips').send({ ...route, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY', ...overrides }).expect(201)).body.id as string;
  const makeGroup = (host: Session, tripId: string) => api(host).post(`/trips/${tripId}/group`).expect(204);
  const join = (who: Session, myTripId: string, targetTripId: string) => api(who).post(`/trips/${myTripId}/join-requests`).send({ targetTripId });
  const approve = (host: Session, tripId: string, who: Session) => api(host).post(`/groups/${tripId}/requests/${who.user.id}/approve`);
  const rows = (tripId: string) => ctx.prisma.tripMember.findMany({ where: { tripId }, orderBy: { createdAt: 'asc' } });
  const statusOf = async (tripId: string, who: Session) => (await ctx.prisma.tripMember.findUnique({ where: { tripId_userId: { tripId, userId: who.user.id } } }))?.status;

  // A host with a group trip. `askers` are people who have sent a join request.
  const groupWith = async (hostGender: Gender = 'FEMALE', hostOverrides = {}) => {
    const host = await user(hostGender, 'Hema');
    const tripId = await postTrip(host, hostOverrides);
    await makeGroup(host, tripId);
    return { host, tripId };
  };
  // A new verified user with a solo trip on the same route who asked to join.
  const asker = async (tripId: string, gender: Gender = 'FEMALE', name = 'Asker', overrides = {}) => {
    const who = await user(gender, name);
    const myTripId = await postTrip(who, overrides);
    await join(who, myTripId, tripId).expect(201);
    return { who, myTripId };
  };
  // A new member who asked and was approved.
  const member = async (host: Session, tripId: string, gender: Gender = 'FEMALE', name = 'Member') => {
    const { who, myTripId } = await asker(tripId, gender, name);
    await approve(host, tripId, who).expect(204);
    return { who, myTripId };
  };

  describe('becoming a group and being found', () => {
    it('the host turns an open trip into a group (a repeat is a no-op), and my trips shows its counts; a solo trip shows group null', async () => {
      const host = await user();
      const tripId = await postTrip(host);
      const solo = await postTrip(host, { dateFrom: day(20), dateTo: day(21) });
      expect((await api(host).get('/trips/mine').expect(200)).body.every((trip: { group: unknown }) => trip.group === null)).toBe(true);

      await makeGroup(host, tripId);
      await makeGroup(host, tripId);

      const mine = (await api(host).get('/trips/mine').expect(200)).body as { id: string; group: unknown }[];
      expect(mine.find((trip) => trip.id === tripId)?.group).toEqual({ memberCount: 1, pendingCount: 0 });
      expect(mine.find((trip) => trip.id === solo)?.group).toBeNull();
      expect(await rows(tripId)).toMatchObject([{ userId: host.user.id, status: 'MEMBER' }]);
    });

    it('answers 404 for someone else\'s trip, 400 for a closed trip, 403 for an unverified host', async () => {
      const host = await user();
      const tripId = await postTrip(host);
      const other = await user();
      await api(other).post(`/trips/${tripId}/group`).expect(404);

      const unverified = await loginWithCompleteProfile(ctx);
      const unverifiedTrip = await postTrip(unverified as Session);
      await api(unverified).post(`/trips/${unverifiedTrip}/group`).expect(403).expect((res) => expect(res.body.message).toBe('Verify your ID before starting a group'));
      expect(await ctx.prisma.trip.findUnique({ where: { id: unverifiedTrip } })).toMatchObject({ isGroup: false });

      await api(host).post(`/trips/${tripId}/close`).expect(204);
      await api(host).post(`/trips/${tripId}/group`).expect(400);
    });

    it('a group card in the deck carries the member count and the gender mix as counts; LIKE on it is 409, PASS works; the host\'s own deck and swipes are 409', async () => {
      const { host, tripId } = await groupWith('FEMALE');
      const seeker = await user('MALE', 'Sam');
      const seekerTrip = await postTrip(seeker);
      const solo = await user('MALE', 'Solo');
      await postTrip(solo);

      const deck = (await api(seeker).get(`/trips/${seekerTrip}/deck`).expect(200)).body.items as { id: string; group: unknown }[];
      expect(deck.find((card) => card.id === tripId)?.group).toEqual({ memberCount: 1, maxMembers: 6, genderCounts: { FEMALE: 1, MALE: 0, OTHER: 0 } });
      expect(deck.filter((card) => card.group === null)).toHaveLength(1); // the solo trip

      await api(seeker).post(`/trips/${seekerTrip}/swipes`).send({ targetTripId: tripId, action: 'LIKE' }).expect(409).expect((res) => {
        expect(res.body.message).toBe('This is a group trip. Update Saathi to ask to join.');
      });
      expect(await ctx.prisma.swipe.count()).toBe(0);
      expect(await ctx.prisma.request.count()).toBe(0);
      await api(seeker).post(`/trips/${seekerTrip}/swipes`).send({ targetTripId: tripId, action: 'PASS' }).expect(201);

      await api(host).get(`/trips/${tripId}/deck`).expect(409).expect((res) => expect(res.body.message).toBe('Group trips grow by join requests'));
      await api(host).post(`/trips/${tripId}/swipes`).send({ targetTripId: tripId, action: 'PASS' }).expect(409);
    });

    it('a trip someone liked before it became a group shows again, a trip they passed does not', async () => {
      const host = await user('FEMALE', 'Hema');
      const tripId = await postTrip(host);
      const liker = await user('MALE', 'Liker');
      const likerTrip = await postTrip(liker);
      const passer = await user('MALE', 'Passer');
      const passerTrip = await postTrip(passer);
      await api(liker).post(`/trips/${likerTrip}/swipes`).send({ targetTripId: tripId, action: 'LIKE' }).expect(201);
      await api(passer).post(`/trips/${passerTrip}/swipes`).send({ targetTripId: tripId, action: 'PASS' }).expect(201);
      const ids = async (who: Session, trip: string) => ((await api(who).get(`/trips/${trip}/deck`).expect(200)).body.items as { id: string }[]).map((card) => card.id);
      expect(await ids(liker, likerTrip)).not.toContain(tripId);

      await makeGroup(host, tripId);

      expect(await ids(liker, likerTrip)).toContain(tripId);
      expect(await ids(passer, passerTrip)).not.toContain(tripId);
    });

    it('a women-only requester sees only groups whose members are all women, and cannot ask to join the others', async () => {
      const { host, tripId } = await groupWith('FEMALE');
      await member(host, tripId, 'MALE', 'Mohan');
      const requester = await user('FEMALE', 'Rani');
      const myTrip = await postTrip(requester, { lookingFor: 'WOMEN' });

      expect(((await api(requester).get(`/trips/${myTrip}/deck`).expect(200)).body.items as unknown[]).length).toBe(0);
      await join(requester, myTrip, tripId).expect(404);
    });

    it('a group is hidden from someone with a block with any member, in either direction, and the card never names who blocked', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const a = await user('FEMALE', 'Blocker');
      const aTrip = await postTrip(a);
      const b = await user('FEMALE', 'Blocked');
      const bTrip = await postTrip(b);
      await api(a).post('/blocks').send({ userId: m.who.user.id }).expect(204);
      await api(m.who).post('/blocks').send({ userId: b.user.id }).expect(204);

      for (const [who, trip] of [[a, aTrip], [b, bTrip]] as const) {
        expect(((await api(who).get(`/trips/${trip}/deck`).expect(200)).body.items as { id: string }[]).map((card) => card.id)).not.toContain(tripId);
        await join(who, trip, tripId).expect(404);
      }
    });
  });

  describe('join requests, approval and the 6-seat cap', () => {
    it('a verified requester asks from their own open solo trip; the host is pushed with the first name; the request waits as PENDING', async () => {
      const { host, tripId } = await groupWith();
      const who = await user('FEMALE', 'Asha Rao');
      const myTrip = await postTrip(who);

      await join(who, myTrip, tripId).expect(201).expect((res) => expect(res.body).toEqual({ status: 'PENDING' }));

      expect(await statusOf(tripId, who)).toBe('PENDING');
      expect(ctx.pushes).toEqual([
        { userIds: [host.user.id], push: { title: 'New join request', body: 'Asha wants to join your Manali trip', url: `groups/${tripId}`, tag: `group-${tripId}-requests` } },
      ]);
      const mine = (await api(who).get('/groups').expect(200)).body;
      expect(mine).toMatchObject([{ tripId, myStatus: 'PENDING', isHost: false, unreadCount: 0, lastMessage: null }]);
      await api(who).get(`/groups/${tripId}`).expect(404); // not a member yet
      const hostList = (await api(host).get('/groups').expect(200)).body;
      expect(hostList[0]).toMatchObject({ myStatus: 'MEMBER', isHost: true, pendingCount: 1, memberCount: 1, maxMembers: 6 });
    });

    it('refuses an unverified requester (403), a second request for the same group (404, every outcome is final), my own group trip as the deck (409), and a solo target (404)', async () => {
      const { host, tripId } = await groupWith();
      const unverified = await loginWithCompleteProfile(ctx);
      const unverifiedTrip = await postTrip(unverified as Session);
      await join(unverified as Session, unverifiedTrip, tripId).expect(403).expect((res) => expect(res.body.message).toBe('Verify your ID before asking to join'));

      const { who, myTripId } = await asker(tripId);
      await join(who, myTripId, tripId).expect(404);
      await api(host).post(`/groups/${tripId}/requests/${who.user.id}/decline`).expect(204);
      await join(who, myTripId, tripId).expect(404);

      await join(host, tripId, tripId).expect(409).expect((res) => expect(res.body.message).toBe('Group trips grow by join requests'));
      const soloHost = await user();
      const soloTrip = await postTrip(soloHost);
      const other = await user();
      const otherTrip = await postTrip(other);
      await join(other, otherTrip, soloTrip).expect(404);
    });

    it('answers 429 for the 11th join request of the day', async () => {
      const who = await user('FEMALE', 'Eager');
      const myTrip = await postTrip(who);
      for (let i = 0; i < 10; i += 1) {
        const { tripId } = await groupWith('FEMALE');
        await join(who, myTrip, tripId).expect(201);
      }
      const { tripId } = await groupWith('FEMALE');
      await join(who, myTrip, tripId).expect(429).expect((res) => expect(res.body.message).toBe('You have sent too many join requests today'));
    });

    it('approve: the requester becomes a member and is pushed; decline: final, with its own push; only the host may decide (404 otherwise)', async () => {
      const { host, tripId } = await groupWith();
      const a = await asker(tripId, 'FEMALE', 'Ann');
      const b = await asker(tripId, 'FEMALE', 'Bea');
      ctx.pushes.length = 0;

      await api(a.who).post(`/groups/${tripId}/requests/${b.who.user.id}/approve`).expect(404);
      await approve(host, tripId, a.who).expect(204);
      await api(host).post(`/groups/${tripId}/requests/${b.who.user.id}/decline`).expect(204);

      expect(await statusOf(tripId, a.who)).toBe('MEMBER');
      expect(await statusOf(tripId, b.who)).toBe('DECLINED');
      expect(ctx.pushes.map((p) => [p.userIds, p.push.title, p.push.body, p.push.url])).toEqual([
        [[a.who.user.id], "You're in", 'Hema added you to the Manali group', `groups/${tripId}`],
        [[b.who.user.id], 'Join request', 'Your request to join the Manali trip was not accepted', 'requests'],
      ]);
      await approve(host, tripId, b.who).expect(409).expect((res) => expect(res.body.message).toBe('This request is no longer available'));
      await api(host).post(`/groups/${tripId}/requests/${b.who.user.id}/decline`).expect(409);
    });

    it('two approvals for the last seat at once: exactly one wins, the group never passes 6, and the rest are declined', async () => {
      const { host, tripId } = await groupWith();
      for (let i = 0; i < 4; i += 1) await member(host, tripId, 'FEMALE', `M${i}`); // host + 4 = 5
      const late = [await asker(tripId, 'FEMALE', 'L1'), await asker(tripId, 'FEMALE', 'L2'), await asker(tripId, 'FEMALE', 'L3')];

      const results = await Promise.all(late.map((l) => approve(host, tripId, l.who)));

      expect(results.map((res) => res.status).sort()).toEqual([204, 409, 409]);
      expect(await ctx.prisma.tripMember.count({ where: { tripId, status: 'MEMBER' } })).toBe(6);
      expect(await ctx.prisma.tripMember.count({ where: { tripId, status: 'PENDING' } })).toBe(0);
    });

    it('approvals wait for the group lock: while another transaction holds it nothing is decided, and afterwards the seats are handed out one at a time', async () => {
      const { host, tripId } = await groupWith();
      for (let i = 0; i < 4; i += 1) await member(host, tripId, 'FEMALE', `M${i}`); // host + 4 = 5, one seat left
      const x = await asker(tripId, 'FEMALE', 'Xena');
      const y = await asker(tripId, 'FEMALE', 'Yara');
      let acquired!: () => void;
      let release!: () => void;
      const lockTaken = new Promise<void>((resolve) => (acquired = resolve));
      const held = new Promise<void>((resolve) => (release = resolve));
      // Stands in for a concurrent approval that is in the middle of counting the members.
      const holder = ctx.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
          acquired();
          await held;
        },
        { timeout: 20_000 },
      );
      await lockTaken;
      let finished = 0;
      const results = [x, y].map((l) => approve(host, tripId, l.who).then((res) => { finished += 1; return res; }));
      await new Promise((resolve) => setTimeout(resolve, 600));

      expect(finished).toBe(0);
      expect(await ctx.prisma.tripMember.count({ where: { tripId, status: 'MEMBER' } })).toBe(5);
      release();
      await holder;
      const done = await Promise.all(results);

      expect(done.map((res) => res.status).sort()).toEqual([204, 409]);
      expect(await ctx.prisma.tripMember.count({ where: { tripId, status: 'MEMBER' } })).toBe(6);
    });

    it('the 6th approval declines every other pending request in the same step and pushes them "group is full"; a 7th join request is 409', async () => {
      const { host, tripId } = await groupWith();
      for (let i = 0; i < 4; i += 1) await member(host, tripId, 'FEMALE', `M${i}`);
      const last = await asker(tripId, 'FEMALE', 'Last');
      const waiting = await asker(tripId, 'FEMALE', 'Waiting');
      ctx.pushes.length = 0;

      await approve(host, tripId, last.who).expect(204);

      expect(await statusOf(tripId, waiting.who)).toBe('DECLINED');
      expect(ctx.pushes.map((p) => [p.userIds, p.push.body])).toContainEqual([[waiting.who.user.id], 'The Manali group is now full']);
      const late = await user('FEMALE', 'Late');
      const lateTrip = await postTrip(late);
      await join(late, lateTrip, tripId).expect(409).expect((res) => expect(res.body.message).toBe('This group is full'));
      const card = ((await api(late).get(`/trips/${lateTrip}/deck`).expect(200)).body.items as { id: string; group: unknown }[]).find((item) => item.id === tripId)!;
      expect(card.group).toMatchObject({ memberCount: 6, maxMembers: 6 }); // the full card still shows
    });

    it('a block between the requester and a member after the request: approving answers 409 and the row is DECLINED for good (the decision is committed, not rolled back)', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const a = await asker(tripId, 'FEMALE', 'Ann');
      await ctx.prisma.block.create({ data: { blockerId: a.who.user.id, blockedId: m.who.user.id } });
      ctx.pushes.length = 0;

      await approve(host, tripId, a.who).expect(409).expect((res) => expect(res.body.message).toBe('This request is no longer available'));

      expect(await statusOf(tripId, a.who)).toBe('DECLINED');
      expect(ctx.pushes).toEqual([]);
    });

    it('a requester whose own preference no longer fits the members is declined at approval (a women-only requester, a man joined meanwhile)', async () => {
      const { host, tripId } = await groupWith();
      const women = await asker(tripId, 'FEMALE', 'Rani', { lookingFor: 'WOMEN' });
      await member(host, tripId, 'MALE', 'Mohan'); // joins after Rani asked

      await approve(host, tripId, women.who).expect(409);

      expect(await statusOf(tripId, women.who)).toBe('DECLINED');
    });
  });

  describe('membership', () => {
    it('leave and withdraw are final; the host cannot leave; the host removes a member (final); a stranger gets 404 on every route', async () => {
      const { host, tripId } = await groupWith();
      const m1 = await member(host, tripId, 'FEMALE', 'One');
      const m2 = await member(host, tripId, 'FEMALE', 'Two');
      const pending = await asker(tripId, 'FEMALE', 'Pending');

      await api(host).post(`/groups/${tripId}/leave`).expect(400).expect((res) => expect(res.body.message).toBe('As the host, close the trip to end the group'));
      await api(m1.who).post(`/groups/${tripId}/leave`).expect(204);
      await api(pending.who).post(`/groups/${tripId}/leave`).expect(204);
      await api(host).post(`/groups/${tripId}/members/${host.user.id}/remove`).expect(400);
      await api(m1.who).post(`/groups/${tripId}/members/${m2.who.user.id}/remove`).expect(404); // not the host
      await api(host).post(`/groups/${tripId}/members/${m2.who.user.id}/remove`).expect(204);
      await api(host).post(`/groups/${tripId}/members/${m1.who.user.id}/remove`).expect(409);

      expect([await statusOf(tripId, m1.who), await statusOf(tripId, pending.who), await statusOf(tripId, m2.who)]).toEqual(['LEFT', 'LEFT', 'REMOVED']);
      // Final: none of them can ask again, and none can open the chat.
      for (const who of [m1.who, pending.who, m2.who]) {
        await join(who, who === m1.who ? m1.myTripId : who === m2.who ? m2.myTripId : pending.myTripId, tripId).expect(404);
        for (const request of [api(who).get(`/groups/${tripId}`), api(who).get(`/groups/${tripId}/messages`), api(who).post(`/groups/${tripId}/messages`).send({ body: 'hi' }), api(who).post(`/groups/${tripId}/leave`)]) {
          await request.expect(404);
        }
      }
      const stranger = await user();
      for (const request of [
        api(stranger).get(`/groups/${tripId}`),
        api(stranger).get(`/groups/${tripId}/messages`),
        api(stranger).post(`/groups/${tripId}/messages`).send({ body: 'hi' }),
        api(stranger).post(`/groups/${tripId}/leave`),
        api(stranger).post(`/groups/${tripId}/requests/${host.user.id}/approve`),
        api(stranger).post(`/groups/${tripId}/members/${host.user.id}/remove`),
      ]) {
        await request.expect(404);
      }
      await api(stranger).get('/groups/not-a-trip').expect(404);
    });

    it('the host closing the trip ends the group: pending requests are declined, the chat cannot be opened (403) and the group stays in the list as ended', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      const pending = await asker(tripId, 'FEMALE', 'Pending');
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'before' }).expect(201);

      await api(host).post(`/trips/${tripId}/close`).expect(204);

      expect(await statusOf(tripId, pending.who)).toBe('DECLINED');
      for (const who of [host, m.who]) {
        await api(who).get(`/groups/${tripId}/messages`).expect(403).expect((res) => expect(res.body.message).toBe('This group has ended'));
        await api(who).post(`/groups/${tripId}/messages`).send({ body: 'after' }).expect(403);
        expect((await api(who).get('/groups').expect(200)).body).toMatchObject([{ tripId, ended: true, lastMessage: null, unreadCount: 0 }]);
      }
      expect((await api(pending.who).get('/groups').expect(200)).body).toEqual([]);
      await approve(host, tripId, pending.who).expect(409);
    });

    it('the detail shows members with the host flagged and no phone numbers; the host also sees each requester\'s card profile, a member does not', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const pending = await asker(tripId, 'MALE', 'Pending');

      const forHost = (await api(host).get(`/groups/${tripId}`).expect(200)).body;
      const forMember = (await api(m.who).get(`/groups/${tripId}`).expect(200)).body;

      expect(forHost.members.map((x: { id: string; isHost: boolean }) => [x.id, x.isHost]).sort()).toEqual(
        [[host.user.id, true], [m.who.user.id, false]].sort(),
      );
      expect(forHost.pending).toMatchObject([{ user: { id: pending.who.user.id, gender: 'MALE', verified: true } }]);
      expect(forMember.pending).toEqual([]);
      expect(forMember).toMatchObject({ isHost: false, memberCount: 2, maxMembers: 6, myStatus: 'MEMBER' });
      expect(JSON.stringify([forHost, forMember])).not.toMatch(/\+91\d{8}/);
    });
  });

  describe('group chat', () => {
    it('members chat; messages come back oldest first and page by cursor; the cursor must belong to this group; the body is validated', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      for (const body of ['one', 'two', 'three']) await api(m.who).post(`/groups/${tripId}/messages`).send({ body }).expect(201);
      const other = await groupWith();
      const foreign = (await api(other.host).post(`/groups/${other.tripId}/messages`).send({ body: 'elsewhere' }).expect(201)).body.id;

      const all = (await api(host).get(`/groups/${tripId}/messages`).expect(200)).body as { id: string; body: string }[];
      expect(all.map((x) => x.body)).toEqual(['one', 'two', 'three']);
      const older = (await api(host).get(`/groups/${tripId}/messages`).query({ before: all[2].id, limit: 1 }).expect(200)).body;
      expect(older.map((x: { body: string }) => x.body)).toEqual(['two']);
      await api(host).get(`/groups/${tripId}/messages`).query({ before: foreign }).expect(400).expect((res) => expect(res.body.message).toBe('Unknown message'));
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: '   ' }).expect(400);
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'x'.repeat(2001) }).expect(400);
    });

    it('unread counts messages after my last read, not my own; reading or sending resets it', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      await api(host).post(`/groups/${tripId}/messages`).send({ body: 'a' }).expect(201);
      await api(host).post(`/groups/${tripId}/messages`).send({ body: 'b' }).expect(201);
      const unread = async (who: Session) => (await api(who).get('/groups').expect(200)).body[0].unreadCount;

      expect(await unread(m.who)).toBe(2);
      expect(await unread(host)).toBe(0);
      await api(m.who).get(`/groups/${tripId}/messages`).expect(200);
      expect(await unread(m.who)).toBe(0);
      await api(host).post(`/groups/${tripId}/messages`).send({ body: 'c' }).expect(201);
      expect(await unread(m.who)).toBe(1);
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'd' }).expect(201);
      expect(await unread(m.who)).toBe(0);
    });

    it('a block between two members hides each one\'s messages from the other, in history, unread, the last message and pushes; the host and others still see both', async () => {
      const { host, tripId } = await groupWith();
      const a = await member(host, tripId, 'FEMALE', 'Ann');
      const b = await member(host, tripId, 'FEMALE', 'Bea');
      await api(a.who).post('/blocks').send({ userId: b.who.user.id }).expect(204);
      expect(await statusOf(tripId, a.who)).toBe('MEMBER'); // neither is the host: both stay
      expect(await statusOf(tripId, b.who)).toBe('MEMBER');
      ctx.pushes.length = 0;

      await api(b.who).post(`/groups/${tripId}/messages`).send({ body: 'from Bea' }).expect(201);
      await api(a.who).post(`/groups/${tripId}/messages`).send({ body: 'from Ann' }).expect(201);

      // The host's own unread count first: reading the history below marks it read.
      expect((await api(host).get('/groups').expect(200)).body[0]).toMatchObject({ unreadCount: 2, lastMessage: { body: 'from Ann' } });
      const bodies = async (who: Session) => ((await api(who).get(`/groups/${tripId}/messages`).expect(200)).body as { body: string }[]).map((x) => x.body);
      expect(await bodies(a.who)).toEqual(['from Ann']);
      expect(await bodies(b.who)).toEqual(['from Bea']);
      expect(await bodies(host)).toEqual(['from Bea', 'from Ann']);
      const item = async (who: Session) => (await api(who).get('/groups').expect(200)).body[0];
      expect(await item(a.who)).toMatchObject({ unreadCount: 0, lastMessage: { body: 'from Ann' } });
      expect(ctx.pushes.flatMap((p) => p.userIds)).not.toContain(a.who.user.id); // Bea's message never reached Ann ...
      expect(ctx.pushes.some((p) => p.userIds.includes(b.who.user.id))).toBe(false); // ... nor Ann's Bea
    });

    it('pushes one member at most once per quiet stretch, even when two members send at the same moment; the push has the destination and first name, never the text', async () => {
      const { host, tripId } = await groupWith();
      const a = await member(host, tripId, 'FEMALE', 'Ann Rao');
      const b = await member(host, tripId, 'FEMALE', 'Bea Rao');
      ctx.pushes.length = 0;

      await Promise.all([
        api(a.who).post(`/groups/${tripId}/messages`).send({ body: 'private plan one' }).expect(201),
        api(b.who).post(`/groups/${tripId}/messages`).send({ body: 'private plan two' }).expect(201),
      ]);
      await api(a.who).post(`/groups/${tripId}/messages`).send({ body: 'private plan three' }).expect(201);

      const toHost = ctx.pushes.filter((p) => p.userIds.includes(host.user.id));
      expect(toHost).toHaveLength(1);
      expect(toHost[0].push).toMatchObject({ title: 'Manali group', url: `groups/${tripId}`, tag: `group-${tripId}` });
      expect(toHost[0].push.body).toMatch(/^(Ann|Bea) sent a message$/);
      expect(JSON.stringify(ctx.pushes)).not.toContain('private plan');
      // The quiet window is per person: Ann got Bea's push once, Bea got Ann's once.
      expect(ctx.pushes.filter((p) => p.userIds.includes(a.who.user.id)).length).toBeLessThanOrEqual(1);
    });

    it('after the host reads the chat, the quiet window still holds for 5 minutes, and opens again after it', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      ctx.pushes.length = 0;
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'one' }).expect(201);
      await api(host).get(`/groups/${tripId}/messages`).expect(200);
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'two' }).expect(201);
      expect(ctx.pushes.filter((p) => p.userIds.includes(host.user.id))).toHaveLength(1);

      await ctx.prisma.tripMember.update({ where: { tripId_userId: { tripId, userId: host.user.id } }, data: { lastPushedAt: new Date(Date.now() - 6 * 60_000) } });
      await api(host).get(`/groups/${tripId}/messages`).expect(200); // read since the last push
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'three' }).expect(201);
      expect(ctx.pushes.filter((p) => p.userIds.includes(host.user.id))).toHaveLength(2);
    });

    it('1:1 and group messages share one limit of 30 a minute', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      const other = await user();
      const otherTrip = await postTrip(other);
      const request = await ctx.prisma.request.create({ data: { tripId: otherTrip, fromUserId: m.who.user.id, toUserId: other.user.id, status: 'ACCEPTED' } });
      await ctx.prisma.message.createMany({ data: Array.from({ length: 20 }, () => ({ requestId: request.id, senderId: m.who.user.id, body: 'x' })) });
      await ctx.prisma.groupMessage.createMany({ data: Array.from({ length: 9 }, () => ({ tripId, senderId: m.who.user.id, body: 'y' })) });

      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'the 30th' }).expect(201);
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'the 31st' }).expect(429);
    });
  });

  describe('realtime', () => {
    const connect = (token: string) => {
      const socket = io(`${baseUrl}/chat`, { auth: { token }, transports: ['websocket'], reconnection: false });
      open.push(socket);
      return new Promise<{ socket: Socket; events: { event: string; payload: unknown }[] }>((resolve, reject) => {
        const events: { event: string; payload: unknown }[] = [];
        socket.onAny((event, payload) => events.push({ event, payload }));
        socket.once('connect', () => resolve({ socket, events }));
        socket.once('connect_error', reject);
      });
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

    it('group-message goes only to current members without a block with the sender; group-updated goes to the people a change concerns; strangers, left and removed people hear nothing', async () => {
      const { host, tripId } = await groupWith();
      const a = await member(host, tripId, 'FEMALE', 'Ann');
      const b = await member(host, tripId, 'FEMALE', 'Bea');
      const gone = await member(host, tripId, 'FEMALE', 'Gone');
      const stranger = await user();
      await api(host).post(`/groups/${tripId}/members/${gone.who.user.id}/remove`).expect(204);
      await api(a.who).post('/blocks').send({ userId: b.who.user.id }).expect(204);
      const sockets = {
        host: await connect(host.accessToken),
        a: await connect(a.who.accessToken),
        b: await connect(b.who.accessToken),
        gone: await connect(gone.who.accessToken),
        stranger: await connect(stranger.accessToken),
      };

      const sent = (await api(b.who).post(`/groups/${tripId}/messages`).send({ body: 'hello' }).expect(201)).body;
      await settle();

      const heard = (who: keyof typeof sockets) => sockets[who].events.filter((e) => e.event === 'group-message');
      expect(heard('host')).toEqual([{ event: 'group-message', payload: { tripId, message: sent } }]);
      expect(heard('b')).toHaveLength(1); // the sender's other tabs
      expect(heard('a')).toHaveLength(0); // Ann has a block with Bea
      expect(heard('gone')).toHaveLength(0);
      expect(heard('stranger')).toHaveLength(0);

      sockets.host.events.length = sockets.gone.events.length = sockets.stranger.events.length = sockets.a.events.length = 0;
      await api(a.who).post(`/groups/${tripId}/leave`).expect(204);
      await settle();
      const updated = (who: keyof typeof sockets) => sockets[who].events.filter((e) => e.event === 'group-updated');
      expect(updated('host')).toEqual([{ event: 'group-updated', payload: { tripId } }]);
      expect(updated('a')).toHaveLength(1);
      expect(updated('stranger')).toHaveLength(0);
      expect(updated('gone')).toHaveLength(0);
    });
  });

  describe('blocks', () => {
    it('a block between the host and a member removes the member; between the host and a pending requester it declines the request; both sides get group-updated', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const pending = await asker(tripId, 'FEMALE', 'Pending');
      const hostSocket = await new Promise<Socket>((resolve) => {
        const socket = io(`${baseUrl}/chat`, { auth: { token: host.accessToken }, transports: ['websocket'], reconnection: false });
        open.push(socket);
        socket.once('connect', () => resolve(socket));
      });
      const updated = new Promise((resolve) => hostSocket.once('group-updated', resolve));

      await api(m.who).post('/blocks').send({ userId: host.user.id }).expect(204);
      await api(host).post('/blocks').send({ userId: pending.who.user.id }).expect(204);

      expect(await statusOf(tripId, m.who)).toBe('REMOVED');
      expect(await statusOf(tripId, pending.who)).toBe('DECLINED');
      expect(await statusOf(tripId, host)).toBe('MEMBER');
      expect(await updated).toEqual({ tripId });
      await api(m.who).get(`/groups/${tripId}/messages`).expect(404);
    });

    it('a block between a pending requester and another member (not the host) declines the request', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const pending = await asker(tripId, 'FEMALE', 'Pending');

      await api(pending.who).post('/blocks').send({ userId: m.who.user.id }).expect(204);

      expect(await statusOf(tripId, pending.who)).toBe('DECLINED');
      expect(await statusOf(tripId, m.who)).toBe('MEMBER');
    });
  });

  describe('account deletion and bans', () => {
    it('deleting a member\'s account: their rows become LEFT, their group messages are blanked, the others are told; the group goes on', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId, 'FEMALE', 'Mira');
      const pendingElsewhere = await groupWith();
      await join(m.who, m.myTripId, pendingElsewhere.tripId).expect(201);
      await api(m.who).post(`/groups/${tripId}/messages`).send({ body: 'my words' }).expect(201);

      await api(m.who).delete('/me').expect(204);

      expect(await statusOf(tripId, m.who)).toBe('LEFT');
      expect(await statusOf(pendingElsewhere.tripId, m.who)).toBe('LEFT');
      expect(await ctx.prisma.groupMessage.findMany({ where: { tripId } })).toMatchObject([{ body: '', deletedAt: expect.any(Date) }]);
      const messages = (await api(host).get(`/groups/${tripId}/messages`).expect(200)).body;
      expect(messages).toMatchObject([{ body: null, deleted: true }]);
      await api(host).get(`/groups/${tripId}`).expect(200);
      expect(await ctx.prisma.trip.findUnique({ where: { id: tripId } })).toMatchObject({ status: 'OPEN' });
    });

    it('deleting the host\'s account ends the group: the trip closes, pending requests are declined, members get 403 on the chat', async () => {
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      const pending = await asker(tripId, 'FEMALE', 'Pending');

      await api(host).delete('/me').expect(204);

      expect(await ctx.prisma.trip.findUnique({ where: { id: tripId } })).toMatchObject({ status: 'CLOSED' });
      expect(await statusOf(tripId, pending.who)).toBe('DECLINED');
      expect(await statusOf(tripId, host)).toBe('LEFT');
      await api(m.who).get(`/groups/${tripId}/messages`).expect(403);
      expect((await api(m.who).get('/groups').expect(200)).body).toMatchObject([{ tripId, ended: true }]);
    });

    it('banning a member removes them (REMOVED) and they lose access at once; banning the host closes the group', async () => {
      const admin = await loginAsAdmin(ctx);
      const { host, tripId } = await groupWith();
      const m = await member(host, tripId);
      const pending = await asker(tripId, 'FEMALE', 'Pending');

      await api(admin).post(`/admin/users/${m.who.user.id}/ban`).send({ reason: 'Harassment' }).expect(204);
      expect(await statusOf(tripId, m.who)).toBe('REMOVED');
      await api(m.who).get(`/groups/${tripId}`).expect(403); // ACCOUNT_SUSPENDED
      expect(await ctx.prisma.tripMember.count({ where: { tripId, status: 'MEMBER' } })).toBe(1);

      await api(admin).post(`/admin/users/${host.user.id}/ban`).send({ reason: 'Harassment' }).expect(204);
      expect(await ctx.prisma.trip.findUnique({ where: { id: tripId } })).toMatchObject({ status: 'CLOSED' });
      expect(await statusOf(tripId, pending.who)).toBe('DECLINED');
      expect(await statusOf(tripId, host)).toBe('REMOVED');
    });
  });
});
