import { addDays, todayIST } from '../src/trips/dates';
import { bearer, createTestApp, login, loginVerified, resetDb, TestContext } from './helpers';

type Session = Awaited<ReturnType<typeof loginVerified>>;
type Gender = 'MALE' | 'FEMALE' | 'OTHER';

const TOKEN_FORMAT = /^[A-Za-z0-9_-]{22}$/;
const GONE = { statusCode: 404, message: 'This link no longer works', error: 'Not Found' };

describe('WhatsApp share links (e2e)', () => {
  let ctx: TestContext;
  let jaipur: number;
  let manali: number;
  const day = (offset: number) => addDays(todayIST(), offset);
  const date = (offset: number) => new Date(`${day(offset)}T00:00:00Z`);

  beforeAll(async () => {
    ctx = await createTestApp();
  });
  afterAll(() => ctx.app.close());
  beforeEach(async () => {
    // Trip creation announces in the background; let it finish so TRUNCATE does not deadlock with it.
    await ctx.settle();
    await resetDb(ctx.prisma);
    jaipur = (await ctx.prisma.city.create({ data: { name: 'Jaipur', state: 'X' } })).id;
    manali = (await ctx.prisma.city.create({ data: { name: 'Manali', state: 'X' } })).id;
  });

  const user = (gender: Gender = 'FEMALE', name = 'Asha Rao') => loginVerified(ctx, { gender, name });
  // Written straight to the database: the share rules do not depend on how the trip was posted.
  const makeTrip = (owner: Session, overrides: Record<string, unknown> = {}) =>
    ctx.prisma.trip
      .create({ data: { ownerId: owner.user.id, sourceCityId: jaipur, destCityId: manali, dateFrom: date(10), dateTo: date(12), mode: 'BUS', lookingFor: 'ANY', ...overrides } })
      .then((trip) => trip.id);
  // The two people of a finished match: `from` liked the owner's trip last.
  const makeMatch = (tripId: string, owner: Session, from: Session) =>
    ctx.prisma.request.create({ data: { tripId, fromUserId: from.user.id, toUserId: owner.user.id, status: 'ACCEPTED' } }).then((request) => request.id);
  const share = (who: { accessToken: string }, tripId: string) => ctx.http().post(`/trips/${tripId}/share`).set(bearer(who.accessToken));
  const stop = (who: { accessToken: string }, tripId: string) => ctx.http().delete(`/trips/${tripId}/share`).set(bearer(who.accessToken));
  const shareToken = async (who: { accessToken: string }, tripId: string) => (await share(who, tripId).expect(200)).body.token as string;
  const publicCard = (token: string) => ctx.http().get(`/trips/shared/${token}`);
  const memberView = (who: { accessToken: string }, token: string) => ctx.http().get(`/trips/shared/${token}/member`).set(bearer(who.accessToken));
  const expectGone = (res: { status: number; body: unknown }) => {
    expect(res.status).toBe(404);
    expect(res.body).toEqual(GONE);
  };

  it('1. gives the owner one token per trip: sharing again, or twice at once, returns the same link', async () => {
    const owner = await user();
    const tripId = await makeTrip(owner);

    const first = await shareToken(owner, tripId);
    const again = await shareToken(owner, tripId);
    const [a, b] = await Promise.all([share(owner, tripId), share(owner, tripId)]);

    expect(first).toMatch(TOKEN_FORMAT);
    expect([again, a.body.token, b.body.token]).toEqual([first, first, first]);
    expect(await shareToken(owner, await makeTrip(owner))).not.toBe(first);
  });

  it('2. shows logged-out visitors the full card with the photo, never an id, phone, handle or date of birth, and is never cached or indexed', async () => {
    const owner = await user('FEMALE', 'Priya Nair');
    await ctx.prisma.user.update({ where: { id: owner.user.id }, data: { bio: 'I love hills', instagram: 'priya.secret.handle', interests: ['FOOD'] } });
    const tripId = await makeTrip(owner, { note: 'Window seat', dateFlex: 'ANYTIME' });
    const token = await shareToken(owner, tripId);

    const res = await publicCard(token).expect(200).expect('Cache-Control', 'no-store').expect('X-Robots-Tag', 'noindex, nofollow');

    expect(res.body).toMatchObject({
      destCity: { name: 'Manali' },
      sourceCity: { name: 'Jaipur' },
      dateFrom: day(10),
      dateTo: day(12),
      dateFlex: 'ANYTIME',
      mode: 'BUS',
      lookingFor: 'ANY',
      note: 'Window seat',
      group: null,
      owner: { name: 'Priya Nair', gender: 'FEMALE', bio: 'I love hills', interests: ['FOOD'], verified: true, instagramLinked: true },
    });
    expect(res.body.owner.photoUrl).toEqual(expect.stringContaining('http'));
    for (const key of ['id', 'inCommon', 'distanceKm', 'sameTrain']) expect(res.body).not.toHaveProperty(key);
    expect(res.body.owner).not.toHaveProperty('id');
    // The photo link is the deck's own: its storage path (photos/<user id>/...) names the user, which is how the deck photo works today.
    const text = JSON.stringify({ ...res.body, owner: { ...res.body.owner, photoUrl: null } });
    for (const secret of [tripId, owner.user.id, owner.phone, 'priya.secret.handle', '1995-04-10']) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/"(phone|dob|instagram)"/);
  });

  describe('a match shares the owner\'s trip', () => {
    it('3a. gets its own token, which dies when the match is cancelled', async () => {
      const owner = await user('FEMALE', 'Owner');
      const matcher = await user('MALE', 'Matcher');
      const tripId = await makeTrip(owner);
      const requestId = await makeMatch(tripId, owner, matcher);
      const ownerToken = await shareToken(owner, tripId);

      const matcherToken = await shareToken(matcher, tripId);
      expect(matcherToken).not.toBe(ownerToken);
      expect((await publicCard(matcherToken).expect(200)).body.owner.name).toBe('Owner');

      await ctx.http().post(`/requests/${requestId}/cancel`).set(bearer(matcher.accessToken)).expect(204);

      expectGone(await publicCard(matcherToken));
      expect(await shareToken(owner, tripId)).toBe(ownerToken);
      await publicCard(ownerToken).expect(200);
      await share(matcher, tripId).expect(404);
    });

    it('3b. dies when the owner blocks the match', async () => {
      const owner = await user('FEMALE', 'Owner');
      const matcher = await user('MALE', 'Matcher');
      const tripId = await makeTrip(owner);
      await makeMatch(tripId, owner, matcher);
      const matcherToken = await shareToken(matcher, tripId);
      await publicCard(matcherToken).expect(200);

      await ctx.http().post('/blocks').set(bearer(owner.accessToken)).send({ userId: matcher.user.id }).expect(204);

      expectGone(await publicCard(matcherToken));
    });
  });

  it('4. answers 404 to a stranger and 400 on a closed or ended trip', async () => {
    const owner = await user('FEMALE', 'Owner');
    const matcher = await user('MALE', 'Matcher');
    const stranger = await user('MALE', 'Stranger');
    const tripId = await makeTrip(owner);
    await makeMatch(tripId, owner, matcher);

    await share(stranger, tripId).expect(404).expect({ statusCode: 404, message: 'Trip not found', error: 'Not Found' });
    await share(owner, '00000000-0000-0000-0000-000000000000').expect(404);

    await ctx.prisma.trip.update({ where: { id: tripId }, data: { status: 'CLOSED' } });
    for (const who of [owner, matcher]) await share(who, tripId).expect(400).expect({ statusCode: 400, message: 'This trip is no longer open', error: 'Bad Request' });

    const ended = await makeTrip(owner, { dateFrom: date(-5), dateTo: date(-2) });
    await share(owner, ended).expect(400);
  });

  it('5. stops working when the trip is closed or its end date has passed', async () => {
    const owner = await user();
    const closing = await makeTrip(owner);
    const ending = await makeTrip(owner);
    const closingToken = await shareToken(owner, closing);
    const endingToken = await shareToken(owner, ending);
    await publicCard(closingToken).expect(200);
    await publicCard(endingToken).expect(200);

    await ctx.http().post(`/trips/${closing}/close`).set(bearer(owner.accessToken)).expect(204);
    await ctx.prisma.trip.update({ where: { id: ending }, data: { dateFrom: date(-5), dateTo: date(-1) } });

    expectGone(await publicCard(closingToken));
    expectGone(await publicCard(endingToken));
  });

  it('5b. still works on the last day of the trip', async () => {
    const owner = await user();
    const tripId = await makeTrip(owner, { dateFrom: date(-3), dateTo: date(0) });
    await publicCard(await shareToken(owner, tripId)).expect(200);
  });

  it('6. stops working when the owner is banned or deleted, or the sharing match is banned', async () => {
    const bannedOwner = await user('FEMALE', 'BannedOwner');
    const deletedOwner = await user('FEMALE', 'DeletedOwner');
    const owner = await user('FEMALE', 'Owner');
    const matcher = await user('MALE', 'Matcher');
    const tokens = {
      banned: await shareToken(bannedOwner, await makeTrip(bannedOwner)),
      deleted: await shareToken(deletedOwner, await makeTrip(deletedOwner)),
    };
    const tripId = await makeTrip(owner);
    await makeMatch(tripId, owner, matcher);
    const ownerToken = await shareToken(owner, tripId);
    const matcherToken = await shareToken(matcher, tripId);

    await ctx.prisma.user.update({ where: { id: bannedOwner.user.id }, data: { bannedAt: new Date() } });
    await ctx.prisma.user.update({ where: { id: deletedOwner.user.id }, data: { deletedAt: new Date() } });
    await ctx.prisma.user.update({ where: { id: matcher.user.id }, data: { bannedAt: new Date() } });

    expectGone(await publicCard(tokens.banned));
    expectGone(await publicCard(tokens.deleted));
    expectGone(await publicCard(matcherToken));
    await publicCard(ownerToken).expect(200);
  });

  it('7. lets the owner stop every link, repeatably, and nobody else', async () => {
    const owner = await user('FEMALE', 'Owner');
    const matcher = await user('MALE', 'Matcher');
    const tripId = await makeTrip(owner);
    await makeMatch(tripId, owner, matcher);
    const ownerToken = await shareToken(owner, tripId);
    const matcherToken = await shareToken(matcher, tripId);

    await stop(matcher, tripId).expect(404);
    await publicCard(matcherToken).expect(200);

    await stop(owner, tripId).expect(204);
    await stop(owner, tripId).expect(204);
    expectGone(await publicCard(ownerToken));
    expectGone(await publicCard(matcherToken));

    expect(await shareToken(owner, tripId)).toMatch(TOKEN_FORMAT);
    await ctx.http().delete(`/trips/${tripId}/share`).expect(401);
  });

  it('8. tells a viewer the rule admits "OK" with the ids a like needs, and the like then goes through the normal swipe', async () => {
    const owner = await user('FEMALE', 'Owner');
    const viewer = await user('MALE', 'Viewer');
    const tripId = await makeTrip(owner);
    await ctx.prisma.user.update({ where: { id: viewer.user.id }, data: { interests: ['FOOD'] } });
    await ctx.prisma.user.update({ where: { id: owner.user.id }, data: { interests: ['FOOD', 'TREKKING'] } });
    const token = await shareToken(owner, tripId);

    const res = await memberView(viewer, token).expect(200);

    expect(res.body.like).toBe('OK');
    expect(res.body.item).toMatchObject({ id: tripId, inCommon: 1, distanceKm: null, sameTrain: null, owner: { id: owner.user.id, name: 'Owner' } });
    expect(res.body.item.owner.photoUrl).toEqual(expect.stringContaining('http'));
    expect(JSON.stringify(res.body)).not.toContain(owner.phone);

    const mine = (await ctx.http().post('/trips').set(bearer(viewer.accessToken)).send({ sourceCityId: jaipur, destCityId: manali, dateFrom: day(10), dateTo: day(12), mode: 'BUS', lookingFor: 'ANY' }).expect(201)).body.id;
    const swipe = await ctx.http().post(`/trips/${mine}/swipes`).set(bearer(viewer.accessToken)).send({ targetTripId: res.body.item.id, action: 'LIKE' }).expect(201);
    expect(swipe.body).toEqual({ matched: false });
  });

  it('9. shows a Women-only trip to everyone, and tells a man GENDER and a woman OK', async () => {
    const owner = await user('FEMALE', 'Owner');
    const man = await user('MALE', 'Man');
    const woman = await user('FEMALE', 'Woman');
    const token = await shareToken(owner, await makeTrip(owner, { lookingFor: 'WOMEN' }));

    expect((await publicCard(token).expect(200)).body.lookingFor).toBe('WOMEN');
    expect((await memberView(man, token).expect(200)).body.like).toBe('GENDER');
    expect((await memberView(woman, token).expect(200)).body.like).toBe('OK');
  });

  it('9b. tells a woman GENDER for a Men-only trip', async () => {
    const owner = await user('MALE', 'Owner');
    const woman = await user('FEMALE', 'Woman');
    const token = await shareToken(owner, await makeTrip(owner, { lookingFor: 'MEN' }));

    expect((await publicCard(token).expect(200)).body.lookingFor).toBe('MEN');
    expect((await memberView(woman, token).expect(200)).body.like).toBe('GENDER');
  });

  it('9c. says NOT_AVAILABLE for a group trip the viewer already asked to join', async () => {
    const owner = await user('FEMALE', 'Owner');
    const viewer = await user('MALE', 'Viewer');
    const tripId = await makeTrip(owner, { isGroup: true });
    await ctx.prisma.tripMember.createMany({
      data: [
        { tripId, userId: owner.user.id, status: 'MEMBER' },
        { tripId, userId: viewer.user.id, status: 'PENDING' },
      ],
    });
    const token = await shareToken(owner, tripId);

    const res = await memberView(viewer, token).expect(200);

    expect(res.body.like).toBe('NOT_AVAILABLE');
    expect(res.body.item.group).not.toBeNull();
  });

  it('10. hides the card from a logged-in viewer who has a block with the owner, while the public route still answers', async () => {
    const owner = await user('FEMALE', 'Owner');
    const iBlocked = await user('MALE', 'IBlocked');
    const blockedMe = await user('MALE', 'BlockedMe');
    const token = await shareToken(owner, await makeTrip(owner));
    await ctx.http().post('/blocks').set(bearer(iBlocked.accessToken)).send({ userId: owner.user.id }).expect(204);
    await ctx.http().post('/blocks').set(bearer(owner.accessToken)).send({ userId: blockedMe.user.id }).expect(204);

    expectGone(await memberView(iBlocked, token));
    expectGone(await memberView(blockedMe, token));
    await publicCard(token).expect(200);
  });

  it('11. says OWN_TRIP to the owner, 403 to a viewer without a complete profile, and 401 without a login', async () => {
    const owner = await user('FEMALE', 'Owner');
    const token = await shareToken(owner, await makeTrip(owner));
    const newcomer = await login(ctx);

    expect((await memberView(owner, token).expect(200)).body.like).toBe('OWN_TRIP');
    await memberView(newcomer, token).expect(403).expect({ statusCode: 403, message: 'Complete your profile first', error: 'Forbidden' });
    await ctx.http().get(`/trips/shared/${token}/member`).expect(401);
  });

  it('12. gives a wrong-format token and an unknown token the same 404 body, on both routes', async () => {
    const viewer = await user('MALE', 'Viewer');
    const unknown = 'A'.repeat(22);
    const badTokens = [unknown, 'short', 'x'.repeat(23), `${'A'.repeat(21)}=`, `${'A'.repeat(21)}.`, 'deck'];

    for (const token of badTokens) {
      expectGone(await publicCard(token));
      expectGone(await memberView(viewer, token));
    }
  });

  it('13. shows sharing on /trips/mine after a share and not after the owner stops it', async () => {
    const owner = await user('FEMALE', 'Owner');
    const matcher = await user('MALE', 'Matcher');
    const shared = await makeTrip(owner);
    const other = await makeTrip(owner);
    await makeMatch(other, owner, matcher);
    const sharing = async () => {
      const res = await ctx.http().get('/trips/mine').set(bearer(owner.accessToken)).expect(200);
      return Object.fromEntries(res.body.map((trip: { id: string; sharing: boolean }) => [trip.id, trip.sharing]));
    };
    expect(await sharing()).toEqual({ [shared]: false, [other]: false });

    await shareToken(owner, shared);
    await shareToken(matcher, other);
    expect(await sharing()).toEqual({ [shared]: true, [other]: true });

    await stop(owner, shared).expect(204);
    expect(await sharing()).toEqual({ [shared]: false, [other]: true });
  });
});
