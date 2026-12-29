import { Logger } from '@nestjs/common';
import { Prisma, TripMemberStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

// A membership row that changed, so the people of that group can be told after the commit.
export type GroupChange = { tripId: string; userId: string };

const select = { tripId: true, userId: true } as const;
const logger = new Logger('Groups');

// Takes the people out of every group they are in or asked to join, and ends the groups they host.
// Deletion uses LEFT, a ban uses REMOVED. Runs inside the caller's transaction.
export async function leaveGroups(tx: Prisma.TransactionClient, userIds: string[], status: Extract<TripMemberStatus, 'LEFT' | 'REMOVED'>): Promise<GroupChange[]> {
  const own = await tx.tripMember.updateManyAndReturn({ where: { userId: { in: userIds }, status: { in: ['MEMBER', 'PENDING'] } }, data: { status }, select });
  await tx.trip.updateMany({ where: { ownerId: { in: userIds }, isGroup: true, status: 'OPEN' }, data: { status: 'CLOSED' } });
  const declined = await tx.tripMember.updateManyAndReturn({
    where: { status: 'PENDING', trip: { isGroup: true, ownerId: { in: userIds } } },
    data: { status: 'DECLINED' },
    select,
  });
  return [...own, ...declined];
}

// A block ends a membership only when the host is on one side: the other person is removed, or their pending request declined.
// Two members who are not the host stay in the group; the message filters keep them apart.
export async function endBlockedMemberships(tx: Prisma.TransactionClient, a: string, b: string): Promise<GroupChange[]> {
  const changes: GroupChange[] = [];
  for (const [person, other] of [[a, b], [b, a]]) {
    // Decline before remove: if the host approves this person at the same moment, the decline waits on the row lock and skips it,
    // and the remove that follows then sees the committed MEMBER row.
    changes.push(
      ...(await tx.tripMember.updateManyAndReturn({
        where: { userId: person, status: 'PENDING', trip: { isGroup: true, members: { some: { userId: other, status: 'MEMBER' } } } },
        data: { status: 'DECLINED' },
        select,
      })),
      ...(await tx.tripMember.updateManyAndReturn({ where: { userId: person, status: 'MEMBER', trip: { ownerId: other, isGroup: true } }, data: { status: 'REMOVED' }, select })),
    );
  }
  return changes;
}

export const declinePending = (tx: Prisma.TransactionClient, tripId: string): Promise<GroupChange[]> =>
  tx.tripMember.updateManyAndReturn({ where: { tripId, status: 'PENDING' }, data: { status: 'DECLINED' }, select });

// Tells each affected group's current members, and the people who changed (they may no longer be members). Realtime only, no profile data.
// Called after the commit and never throws: the data is already saved, and the client reloads on reconnect.
export async function announceGroupChanges(prisma: Pick<PrismaService, 'tripMember'>, realtime: Pick<RealtimeService, 'emit'>, changes: GroupChange[]) {
  if (changes.length === 0) return;
  try {
    const tripIds = [...new Set(changes.map((change) => change.tripId))];
    const members = await prisma.tripMember.findMany({ where: { tripId: { in: tripIds }, status: 'MEMBER' }, select });
    for (const tripId of tripIds) {
      const people = [...members, ...changes].filter((row) => row.tripId === tripId).map((row) => row.userId);
      realtime.emit([...new Set(people)], 'group-updated', { tripId });
    }
  } catch (error) {
    logger.warn(`Group update not sent: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
