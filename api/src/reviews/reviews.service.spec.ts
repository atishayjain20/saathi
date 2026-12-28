import { ReviewsService } from './reviews.service';

const ME = 'user-me';
const OTHER = 'user-other';
const REQ = 'req-1';
// The trip ended on 2027-01-10 (Indian date). The first moment of the 11th in India is 18:30 UTC on the 10th.
const AFTER_END = new Date('2027-01-11T06:00:00Z');

const userRow = (id: string, overrides = {}) => ({ id, phone: `+9190000${id.length}0000`, deletedAt: null, bannedAt: null, ...overrides });
const requestRow = (overrides = {}) => ({
  id: REQ,
  status: 'ACCEPTED',
  fromUserId: ME,
  toUserId: OTHER,
  fromUser: userRow(ME, { phone: '+919111111111' }),
  toUser: userRow(OTHER, { phone: '+919222222222' }),
  trip: { dateTo: new Date('2027-01-10T00:00:00Z') },
  ...overrides,
});

function setup() {
  const prisma = {
    request: {
      findFirst: jest.fn().mockResolvedValue(requestRow()),
      findMany: jest.fn().mockResolvedValue([]),
      updateManyAndReturn: jest.fn().mockImplementation(({ where }: { where: { id: { in: string[] } } }) => Promise.resolve(where.id.in.map((id) => ({ id })))),
    },
    block: { count: jest.fn().mockResolvedValue(0) },
    message: { groupBy: jest.fn().mockResolvedValue([{ requestId: REQ, senderId: ME }, { requestId: REQ, senderId: OTHER }]) },
    review: { createMany: jest.fn().mockResolvedValue({ count: 1 }), findMany: jest.fn().mockResolvedValue([]) },
    $queryRaw: jest.fn().mockResolvedValue([]),
  };
  const push = { notify: jest.fn() };
  return { prisma, push, service: new ReviewsService(prisma as never, push as never) };
}

describe('ReviewsService.create', () => {
  it('saves the review for the other participant and answers with the stars', async () => {
    const { service, prisma } = setup();

    await expect(service.create(ME, REQ, { stars: 4, comment: 'Great company' }, AFTER_END)).resolves.toEqual({ stars: 4 });

    expect(prisma.review.createMany).toHaveBeenCalledWith({
      data: [{ requestId: REQ, reviewerId: ME, revieweeId: OTHER, stars: 4, comment: 'Great company' }],
      skipDuplicates: true,
    });
  });

  it("rates the trip owner when the reviewer is the request's sender, and the sender when the reviewer is the owner", async () => {
    const { service, prisma } = setup();
    await service.create(OTHER, REQ, { stars: 5 }, AFTER_END);
    expect(prisma.review.createMany.mock.calls[0][0].data[0]).toMatchObject({ reviewerId: OTHER, revieweeId: ME });
  });

  it.each([undefined, ''])('stores comment %p as null', async (comment) => {
    const { service, prisma } = setup();
    await service.create(ME, REQ, { stars: 3, comment }, AFTER_END);
    expect(prisma.review.createMany.mock.calls[0][0].data[0].comment).toBeNull();
  });

  it('400 for contact details in the comment, before anything is read', async () => {
    const { service, prisma } = setup();
    await expect(service.create(ME, REQ, { stars: 5, comment: 'call 98765 43210' }, AFTER_END)).rejects.toMatchObject({
      status: 400,
      message: 'Comments cannot include phone numbers, links or social media handles',
    });
    expect(prisma.request.findFirst).not.toHaveBeenCalled();
  });

  it('404 for a stranger or an unknown request', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(null);
    await expect(service.create('stranger', REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({ status: 404, message: 'Request not found' });
    expect(prisma.request.findFirst.mock.calls[0][0].where).toMatchObject({ id: REQ, OR: [{ fromUserId: 'stranger' }, { toUserId: 'stranger' }] });
  });

  it('404 when either person blocked the other', async () => {
    const { service, prisma } = setup();
    prisma.block.count.mockResolvedValue(1);
    await expect(service.create(ME, REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({ status: 404, message: 'Request not found' });
  });

  it('403 when the match is not ACCEPTED', async () => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ status: 'CANCELLED' }));
    await expect(service.create(ME, REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({ status: 403, message: 'This chat is closed' });
  });

  it.each([
    ['a demo profile', { phone: '+915111111111' }],
    ['a deleted account', { phone: null, deletedAt: new Date() }],
    ['a banned account', { bannedAt: new Date() }],
  ])('403 when the other person is %s', async (_name, overrides) => {
    const { service, prisma } = setup();
    prisma.request.findFirst.mockResolvedValue(requestRow({ toUser: userRow(OTHER, overrides) }));
    await expect(service.create(ME, REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({ status: 403, message: 'This traveller cannot be reviewed' });
  });

  it('uses the Indian date: the last day of the trip is too early, the next Indian day is fine', async () => {
    const { service } = setup();
    const early = 'You can review this trip after it ends';
    // 18:29 UTC on the 10th is 23:59 on the 10th in India.
    await expect(service.create(ME, REQ, { stars: 5 }, new Date('2027-01-10T18:29:00Z'))).rejects.toMatchObject({ status: 403, message: early });
    await expect(service.create(ME, REQ, { stars: 5 }, new Date('2027-01-10T18:31:00Z'))).resolves.toEqual({ stars: 5 });
  });

  it('closes the window after day 14 in India: day 14 is open, day 15 is closed', async () => {
    const { service } = setup();
    // dateTo + 14 days is 2027-01-24.
    await expect(service.create(ME, REQ, { stars: 5 }, new Date('2027-01-24T18:29:00Z'))).resolves.toEqual({ stars: 5 });
    await expect(service.create(ME, REQ, { stars: 5 }, new Date('2027-01-24T18:31:00Z'))).rejects.toMatchObject({
      status: 403,
      message: 'Reviews for this trip have closed',
    });
  });

  it.each([[[ME]], [[OTHER]], [[]]])('403 when not both people chatted (senders: %j)', async (senders) => {
    const { service, prisma } = setup();
    prisma.message.groupBy.mockResolvedValue(senders.map((senderId) => ({ requestId: REQ, senderId })));
    await expect(service.create(ME, REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({
      status: 403,
      message: 'You can review only people you chatted with',
    });
  });

  it('409 when the review exists already (createMany skipped the duplicate)', async () => {
    const { service, prisma } = setup();
    prisma.review.createMany.mockResolvedValue({ count: 0 });
    await expect(service.create(ME, REQ, { stars: 5 }, AFTER_END)).rejects.toMatchObject({ status: 409, message: 'You have already reviewed this trip' });
  });
});

describe('ReviewsService.statesFor', () => {
  it('canReview when the trip ended, both chatted and I have not rated; myReviewStars null', async () => {
    const { service } = setup();
    const states = await service.statesFor(ME, [requestRow() as never], AFTER_END);
    expect(states.get(REQ)).toEqual({ canReview: true, myReviewStars: null });
  });

  it('after I rated: no canReview, my stars are shown', async () => {
    const { service, prisma } = setup();
    prisma.review.findMany.mockResolvedValue([{ requestId: REQ, stars: 4 }]);
    const states = await service.statesFor(ME, [requestRow() as never], AFTER_END);
    expect(states.get(REQ)).toEqual({ canReview: false, myReviewStars: 4 });
    expect(prisma.review.findMany.mock.calls[0][0].where).toMatchObject({ reviewerId: ME, requestId: { in: [REQ] } });
  });

  it.each([
    ['cancelled', { status: 'CANCELLED' }, AFTER_END],
    ['other is a demo profile', { toUser: userRow(OTHER, { phone: '+915000000000' }) }, AFTER_END],
    ['other is banned', { toUser: userRow(OTHER, { bannedAt: new Date() }) }, AFTER_END],
    ['trip not over yet', {}, new Date('2027-01-10T18:29:00Z')],
    ['window closed', {}, new Date('2027-01-24T18:31:00Z')],
  ])('canReview is false: %s', async (_name, overrides, now) => {
    const { service } = setup();
    const states = await service.statesFor(ME, [requestRow(overrides) as never], now);
    expect(states.get(REQ)).toEqual({ canReview: false, myReviewStars: null });
  });

  it('canReview is false when the other person sent no message', async () => {
    const { service, prisma } = setup();
    prisma.message.groupBy.mockResolvedValue([{ requestId: REQ, senderId: ME }]);
    const states = await service.statesFor(ME, [requestRow() as never], AFTER_END);
    expect(states.get(REQ)).toEqual({ canReview: false, myReviewStars: null });
  });

  it('asks for messages only for requests that can still be rated', async () => {
    const { service, prisma } = setup();
    await service.statesFor(ME, [requestRow({ status: 'CANCELLED' }) as never], AFTER_END);
    expect(prisma.message.groupBy).not.toHaveBeenCalled();
    await service.statesFor(ME, [requestRow() as never], new Date('2027-01-10T06:00:00Z'));
    expect(prisma.message.groupBy).not.toHaveBeenCalled();
  });
});

describe('ReviewsService.ratingsFor', () => {
  const rows = (...items: [string, number, number][]) => items.map(([revieweeId, average, count]) => ({ revieweeId, average, count }));

  it('shows a rating only from 3 counted reviews, rounded to one decimal', async () => {
    const { service, prisma } = setup();
    prisma.$queryRaw.mockResolvedValue(rows(['a', 4.5, 2], ['b', 4.5, 3], ['c', 4.666666, 6]));
    const ratings = await service.ratingsFor(['a', 'b', 'c', 'd']);
    expect(ratings.get('a')).toBeUndefined();
    expect(ratings.get('b')).toEqual({ average: 4.5, count: 3 });
    expect(ratings.get('c')).toEqual({ average: 4.7, count: 6 });
    expect(ratings.get('d')).toBeUndefined();
  });

  it('does not query for no users', async () => {
    const { service, prisma } = setup();
    expect((await service.ratingsFor([])).size).toBe(0);
    expect(prisma.$queryRaw).not.toHaveBeenCalled();
  });
});

describe('ReviewsService.sweepPrompts', () => {
  const named = (id: string, name: string, overrides = {}) => userRow(id, { name, phone: `+9199${id.length}00000${name.length}`, ...overrides });
  const candidate = (overrides = {}) => requestRow({ fromUser: named(ME, 'Asha Rao'), toUser: named(OTHER, 'Bina Shah'), ...overrides });
  const pushedTo = (push: { notify: jest.Mock }) => push.notify.mock.calls.map(([ids]) => ids);

  function sweepSetup(rows = [candidate()]) {
    const made = setup();
    made.prisma.request.findMany.mockResolvedValue(rows);
    return made;
  }

  it('loads accepted, unprompted requests that ended yesterday or earlier (IST) within the window, 50 at most', async () => {
    const { service, prisma } = sweepSetup([]);
    await service.sweepPrompts(AFTER_END);
    const query = prisma.request.findMany.mock.calls[0][0];
    expect(query.take).toBe(50);
    expect(query.where).toMatchObject({
      status: 'ACCEPTED',
      reviewPromptedAt: null,
      trip: { dateTo: { gte: new Date('2026-12-28T00:00:00Z'), lte: new Date('2027-01-10T00:00:00Z') } },
    });
  });

  it('claims the rows, then pushes each participant once with the other first name only', async () => {
    const { service, push, prisma } = sweepSetup();
    await service.sweepPrompts(AFTER_END);
    expect(prisma.request.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: { in: [REQ] }, reviewPromptedAt: null },
      data: { reviewPromptedAt: AFTER_END },
      select: { id: true },
    });
    expect(push.notify).toHaveBeenCalledTimes(2);
    expect(push.notify).toHaveBeenCalledWith([ME], { title: 'How was your trip?', body: 'Rate your trip with Bina', url: `chat/${REQ}`, tag: `review-${REQ}` });
    expect(push.notify).toHaveBeenCalledWith([OTHER], { title: 'How was your trip?', body: 'Rate your trip with Asha', url: `chat/${REQ}`, tag: `review-${REQ}` });
  });

  it('pushes only for the rows this sweep won', async () => {
    const { service, push, prisma } = sweepSetup();
    prisma.request.updateManyAndReturn.mockResolvedValue([]);
    await service.sweepPrompts(AFTER_END);
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('skips the person who already reviewed', async () => {
    const { service, push, prisma } = sweepSetup();
    prisma.review.findMany.mockResolvedValue([{ requestId: REQ, reviewerId: ME }]);
    await service.sweepPrompts(AFTER_END);
    expect(pushedTo(push)).toEqual([[OTHER]]);
  });

  it.each([
    ['only one side chatted', (p: ReturnType<typeof setup>['prisma']) => p.message.groupBy.mockResolvedValue([{ requestId: REQ, senderId: ME }])],
    ['blocked', (p: ReturnType<typeof setup>['prisma']) => p.block.count.mockResolvedValue(1)],
  ])('pushes nobody when %s, but keeps the claim', async (_name, arrange) => {
    const { service, push, prisma } = sweepSetup();
    arrange(prisma);
    await service.sweepPrompts(AFTER_END);
    expect(prisma.request.updateManyAndReturn).toHaveBeenCalled();
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('does not push the other person when someone in the chat is a demo profile', async () => {
    const { service, push } = sweepSetup([candidate({ toUser: named(OTHER, 'Bina', { phone: '+915000000000' }) })]);
    await service.sweepPrompts(AFTER_END);
    expect(pushedTo(push)).toEqual([[OTHER]]);
  });

  it.each([
    ['banned', { bannedAt: new Date() }],
    ['deleted', { deletedAt: new Date() }],
  ])('pushes nobody when one side is %s', async (_name, overrides) => {
    const { service, push } = sweepSetup([candidate({ toUser: named(OTHER, 'Bina', overrides) })]);
    await service.sweepPrompts(AFTER_END);
    expect(push.notify).not.toHaveBeenCalled();
  });

  it('runs at most once in 10 minutes', async () => {
    const { service, prisma } = sweepSetup([]);
    await service.sweepPrompts(AFTER_END);
    await service.sweepPrompts(new Date(AFTER_END.getTime() + 9 * 60_000));
    expect(prisma.request.findMany).toHaveBeenCalledTimes(1);
    await service.sweepPrompts(new Date(AFTER_END.getTime() + 10 * 60_000));
    expect(prisma.request.findMany).toHaveBeenCalledTimes(2);
  });

  it('never throws, even when the database fails', async () => {
    const { service, prisma } = sweepSetup();
    prisma.request.findMany.mockRejectedValue(new Error('db down'));
    await expect(service.sweepPrompts(AFTER_END)).resolves.toBeUndefined();
  });
});
