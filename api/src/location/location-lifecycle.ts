import { Logger } from '@nestjs/common';
import { LocationAudience, Prisma } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';

// A share that was just deleted, with what is needed to tell the people who could see it.
export type EndedShare = { id: string; ownerId: string; audience: LocationAudience; requestId: string | null; tripId: string | null };

const select = { id: true, ownerId: true, audience: true, requestId: true, tripId: true } as const;
const logger = new Logger('Location');

// Deletes the matching shares, and their last point with them. Runs inside the caller's transaction, so the share ends
// with the event that ends it (unmatch, block, leave, ban, ...). Returns what was deleted, for announceEnded after the commit.
export async function endShares(tx: Pick<Prisma.TransactionClient, 'locationShare'>, where: Prisma.LocationShareWhereInput): Promise<EndedShare[]> {
  const ended = await tx.locationShare.findMany({ where, select });
  if (ended.length > 0) await tx.locationShare.deleteMany({ where: { id: { in: ended.map((share) => share.id) } } });
  return ended;
}

// Everything that depends on these accounts: their own shares, shares on matches they are in, and shares in the groups they host
// (those groups end with them). Used by ban and account deletion.
export const endSharesOfUsers = (tx: Pick<Prisma.TransactionClient, 'locationShare'>, userIds: string[]) =>
  endShares(tx, {
    OR: [
      { ownerId: { in: userIds } },
      { audience: 'MATCH', request: { OR: [{ fromUserId: { in: userIds } }, { toUserId: { in: userIds } }] } },
      { audience: 'GROUP', trip: { ownerId: { in: userIds } } },
    ],
  });

// The people who may see this share, never the owner. MATCH: the other person. GROUP: the current members. LINK: nobody (the family page polls).
// With `skipBlocked`, a member with a block with the owner (either direction) is left out.
export async function audienceOf(db: Pick<PrismaService, 'request' | 'tripMember'>, share: EndedShare, skipBlocked: boolean): Promise<string[]> {
  if (share.audience === 'MATCH' && share.requestId) {
    const request = await db.request.findUnique({ where: { id: share.requestId }, select: { fromUserId: true, toUserId: true } });
    return request ? [request.fromUserId, request.toUserId].filter((id) => id !== share.ownerId) : [];
  }
  if (share.audience === 'GROUP' && share.tripId) {
    const members = await db.tripMember.findMany({
      where: { tripId: share.tripId, status: 'MEMBER', userId: { not: share.ownerId }, ...(skipBlocked && { user: notBlockedWith(share.ownerId) }) },
      select: { userId: true },
    });
    return members.map((member) => member.userId);
  }
  return [];
}

// Tells the people who could see each ended share to drop it. Called after the commit; never throws, because the data is already
// saved and the viewer's page also reloads on request-updated, group-updated and reconnect. Blocks are not filtered here:
// someone who saw the share before a block must still hear that it ended, and the event carries no profile or location data.
export async function announceEnded(prisma: Pick<PrismaService, 'request' | 'tripMember'>, realtime: Pick<RealtimeService, 'emit'>, ended: EndedShare[]) {
  for (const share of ended) {
    try {
      const people = await audienceOf(prisma, share, false);
      if (people.length > 0) realtime.emit(people, 'location-ended', { shareId: share.id, requestId: share.requestId, tripId: share.tripId });
    } catch {
      // A fixed message: database error text can carry values.
      logger.warn('Location end not announced');
    }
  }
}
