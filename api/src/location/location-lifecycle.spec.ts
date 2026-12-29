import { Logger } from '@nestjs/common';
import { announceEnded, audienceOf, endShares, endSharesOfUsers } from './location-lifecycle';

const ended = (overrides = {}) => ({ id: 's1', ownerId: 'owner', audience: 'MATCH' as const, requestId: 'r1', tripId: null, ...overrides });

describe('endShares', () => {
  it('deletes exactly the rows it found and returns them', async () => {
    const tx = { locationShare: { findMany: jest.fn().mockResolvedValue([ended(), ended({ id: 's2' })]), deleteMany: jest.fn().mockResolvedValue({ count: 2 }) } };

    const result = await endShares(tx as never, { tripId: 't1' });

    expect(tx.locationShare.findMany.mock.calls[0][0].where).toEqual({ tripId: 't1' });
    expect(tx.locationShare.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['s1', 's2'] } } });
    expect(result.map((share) => share.id)).toEqual(['s1', 's2']);
  });

  it('deletes nothing when nothing matches', async () => {
    const tx = { locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() } };
    expect(await endShares(tx as never, { tripId: 't1' })).toEqual([]);
    expect(tx.locationShare.deleteMany).not.toHaveBeenCalled();
  });
});

describe('endSharesOfUsers', () => {
  it('covers their own shares, shares on their matches, and shares in the groups they host', async () => {
    const tx = { locationShare: { findMany: jest.fn().mockResolvedValue([]), deleteMany: jest.fn() } };
    await endSharesOfUsers(tx as never, ['a', 'b']);
    const ids = { in: ['a', 'b'] };
    expect(tx.locationShare.findMany.mock.calls[0][0].where).toEqual({
      OR: [{ ownerId: ids }, { audience: 'MATCH', request: { OR: [{ fromUserId: ids }, { toUserId: ids }] } }, { audience: 'GROUP', trip: { ownerId: ids } }],
    });
  });
});

describe('audienceOf and announceEnded', () => {
  it('MATCH is the other person, GROUP is the members minus the owner (blocks filtered only on request), LINK is nobody', async () => {
    const db = {
      request: { findUnique: jest.fn().mockResolvedValue({ fromUserId: 'owner', toUserId: 'other' }) },
      tripMember: { findMany: jest.fn().mockResolvedValue([{ userId: 'm1' }]) },
    };
    expect(await audienceOf(db as never, ended(), true)).toEqual(['other']);
    expect(await audienceOf(db as never, ended({ audience: 'GROUP', requestId: null, tripId: 't1' }), false)).toEqual(['m1']);
    expect(db.tripMember.findMany.mock.calls[0][0].where).toEqual({ tripId: 't1', status: 'MEMBER', userId: { not: 'owner' } });
    expect(await audienceOf(db as never, ended({ audience: 'LINK', requestId: null }), true)).toEqual([]);
  });

  it('announces location-ended to each audience without profile or location data, and never throws', async () => {
    const db = {
      request: { findUnique: jest.fn().mockResolvedValueOnce({ fromUserId: 'owner', toUserId: 'other' }).mockRejectedValueOnce(new Error('db down')) },
      tripMember: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const realtime = { emit: jest.fn() };

    await announceEnded(db as never, realtime as never, [ended(), ended({ id: 's2' }), ended({ id: 's3', audience: 'LINK', requestId: null })]);

    expect(realtime.emit).toHaveBeenCalledTimes(1);
    expect(realtime.emit).toHaveBeenCalledWith(['other'], 'location-ended', { shareId: 's1', requestId: 'r1', tripId: null });
  });

  it('logs a fixed message when an announcement fails, never the error text', async () => {
    const db = { request: { findUnique: jest.fn().mockRejectedValue(new Error('secret value 12.97716')) }, tripMember: { findMany: jest.fn() } };
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    await announceEnded(db as never, { emit: jest.fn() } as never, [ended()]);

    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('12.97716');
    warn.mockRestore();
  });
});
