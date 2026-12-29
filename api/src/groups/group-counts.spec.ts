import { groupCards, groupCounts, MAX_GROUP_MEMBERS } from './group-counts';

describe('group counts', () => {
  it('a group holds 6 people at most, the host included', () => expect(MAX_GROUP_MEMBERS).toBe(6));

  it('counts members and waiting requests of many trips in one query, and only those two statuses', async () => {
    const prisma = {
      tripMember: {
        groupBy: jest.fn().mockResolvedValue([
          { tripId: 'a', status: 'MEMBER', _count: { _all: 4 } },
          { tripId: 'a', status: 'PENDING', _count: { _all: 1 } },
          { tripId: 'b', status: 'MEMBER', _count: { _all: 2 } },
        ]),
      },
    };

    const counts = await groupCounts(prisma as never, ['a', 'b', 'c']);

    expect(prisma.tripMember.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.tripMember.groupBy.mock.calls[0][0]).toMatchObject({ by: ['tripId', 'status'], where: { tripId: { in: ['a', 'b', 'c'] }, status: { in: ['MEMBER', 'PENDING'] } } });
    expect(counts.get('a')).toEqual({ memberCount: 4, pendingCount: 1 });
    expect(counts.get('b')).toEqual({ memberCount: 2, pendingCount: 0 });
    expect(counts.get('c')).toEqual({ memberCount: 0, pendingCount: 0 });
  });

  it('gives the card view as counts only (member count, maximum, women, men, other)', async () => {
    const prisma = { tripMember: { findMany: jest.fn().mockResolvedValue([{ tripId: 'a', user: { gender: 'MALE' } }, { tripId: 'a', user: { gender: 'MALE' } }, { tripId: 'a', user: { gender: 'FEMALE' } }]) } };

    const cards = await groupCards(prisma as never, ['a', 'b']);

    expect(cards.get('a')).toEqual({ memberCount: 3, maxMembers: 6, genderCounts: { FEMALE: 1, MALE: 2, OTHER: 0 } });
    expect(cards.get('b')).toEqual({ memberCount: 0, maxMembers: 6, genderCounts: { FEMALE: 0, MALE: 0, OTHER: 0 } });
  });
});
