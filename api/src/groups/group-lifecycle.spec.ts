import { announceGroupChanges, declinePending, endBlockedMemberships, leaveGroups } from './group-lifecycle';

const tx = () => ({
  tripMember: { updateManyAndReturn: jest.fn().mockResolvedValue([]), findMany: jest.fn().mockResolvedValue([]) },
  trip: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
});

describe('leaveGroups', () => {
  it('ends the person\'s own MEMBER and PENDING rows with the given status, and returns what changed', async () => {
    const db = tx();
    db.tripMember.updateManyAndReturn.mockResolvedValueOnce([{ tripId: 't1', userId: 'u1' }]).mockResolvedValueOnce([{ tripId: 't2', userId: 'asker' }]);

    const changes = await leaveGroups(db as never, ['u1'], 'REMOVED');

    expect(db.tripMember.updateManyAndReturn.mock.calls[0][0]).toEqual({
      where: { userId: { in: ['u1'] }, status: { in: ['MEMBER', 'PENDING'] } },
      data: { status: 'REMOVED' },
      select: { tripId: true, userId: true },
    });
    expect(changes).toEqual([{ tripId: 't1', userId: 'u1' }, { tripId: 't2', userId: 'asker' }]);
  });

  it('ends the groups the person hosts: their open group trips close and the PENDING requests there are declined', async () => {
    const db = tx();

    await leaveGroups(db as never, ['u1', 'u2'], 'LEFT');

    expect(db.trip.updateMany).toHaveBeenCalledWith({ where: { ownerId: { in: ['u1', 'u2'] }, isGroup: true, status: 'OPEN' }, data: { status: 'CLOSED' } });
    expect(db.tripMember.updateManyAndReturn.mock.calls[1][0]).toEqual({
      where: { status: 'PENDING', trip: { isGroup: true, ownerId: { in: ['u1', 'u2'] } } },
      data: { status: 'DECLINED' },
      select: { tripId: true, userId: true },
    });
  });
});

describe('endBlockedMemberships', () => {
  it('removes a member who has a block with the host (either side blocked), and declines a pending request when a current member has a block with the requester', async () => {
    const db = tx();
    db.tripMember.updateManyAndReturn
      .mockResolvedValueOnce([{ tripId: 't1', userId: 'b' }]) // b is a member of a's group
      .mockResolvedValueOnce([]) // a is no member of b's group
      .mockResolvedValueOnce([{ tripId: 't3', userId: 'a' }]) // a asked to join a group where b is a member
      .mockResolvedValueOnce([]);

    const changes = await endBlockedMemberships(db as never, 'a', 'b');

    const wheres = db.tripMember.updateManyAndReturn.mock.calls.map((call) => call[0]);
    expect(wheres).toContainEqual({ where: { userId: 'b', status: 'MEMBER', trip: { ownerId: 'a', isGroup: true } }, data: { status: 'REMOVED' }, select: { tripId: true, userId: true } });
    expect(wheres).toContainEqual({ where: { userId: 'a', status: 'MEMBER', trip: { ownerId: 'b', isGroup: true } }, data: { status: 'REMOVED' }, select: { tripId: true, userId: true } });
    expect(wheres).toContainEqual({
      where: { userId: 'a', status: 'PENDING', trip: { isGroup: true, members: { some: { userId: 'b', status: 'MEMBER' } } } },
      data: { status: 'DECLINED' },
      select: { tripId: true, userId: true },
    });
    expect(wheres).toContainEqual({
      where: { userId: 'b', status: 'PENDING', trip: { isGroup: true, members: { some: { userId: 'a', status: 'MEMBER' } } } },
      data: { status: 'DECLINED' },
      select: { tripId: true, userId: true },
    });
    expect(changes).toEqual([{ tripId: 't1', userId: 'b' }, { tripId: 't3', userId: 'a' }]);
  });

  it('never removes a member only because of a block with another member: no query matches two members of a group neither of them hosts', async () => {
    const db = tx();
    await endBlockedMemberships(db as never, 'a', 'b');
    for (const [{ where }] of db.tripMember.updateManyAndReturn.mock.calls) {
      if (where.status === 'MEMBER') expect(where.trip.ownerId).toMatch(/^[ab]$/); // only the host of the group
    }
  });
});

describe('declinePending', () => {
  it('declines every PENDING request of the trip', async () => {
    const db = tx();
    db.tripMember.updateManyAndReturn.mockResolvedValue([{ tripId: 't1', userId: 'x' }]);
    expect(await declinePending(db as never, 't1')).toEqual([{ tripId: 't1', userId: 'x' }]);
    expect(db.tripMember.updateManyAndReturn).toHaveBeenCalledWith({ where: { tripId: 't1', status: 'PENDING' }, data: { status: 'DECLINED' }, select: { tripId: true, userId: true } });
  });
});

describe('announceGroupChanges', () => {
  it('sends group-updated for each affected group to its current members and to the people who changed (who may no longer be members)', async () => {
    const db = tx();
    db.tripMember.findMany.mockResolvedValue([
      { tripId: 't1', userId: 'host' },
      { tripId: 't1', userId: 'm2' },
      { tripId: 't2', userId: 'host2' },
    ]);
    const realtime = { emit: jest.fn() };

    await announceGroupChanges(db as never, realtime as never, [
      { tripId: 't1', userId: 'removed' },
      { tripId: 't1', userId: 'm2' },
      { tripId: 't2', userId: 'asker' },
    ]);

    expect(db.tripMember.findMany).toHaveBeenCalledWith({ where: { tripId: { in: ['t1', 't2'] }, status: 'MEMBER' }, select: { tripId: true, userId: true } });
    expect(realtime.emit).toHaveBeenCalledTimes(2);
    expect(realtime.emit).toHaveBeenCalledWith(['host', 'm2', 'removed'], 'group-updated', { tripId: 't1' });
    expect(realtime.emit).toHaveBeenCalledWith(['host2', 'asker'], 'group-updated', { tripId: 't2' });
  });

  it('does nothing without changes, and never throws: the data is already committed', async () => {
    const db = tx();
    const realtime = { emit: jest.fn() };
    await announceGroupChanges(db as never, realtime as never, []);
    expect(db.tripMember.findMany).not.toHaveBeenCalled();

    db.tripMember.findMany.mockRejectedValue(new Error('db down'));
    await expect(announceGroupChanges(db as never, realtime as never, [{ tripId: 't1', userId: 'u' }])).resolves.toBeUndefined();
    expect(realtime.emit).not.toHaveBeenCalled();
  });
});
