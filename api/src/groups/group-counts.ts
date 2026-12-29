import { Gender } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const MAX_GROUP_MEMBERS = 6;

export type GroupCard = { memberCount: number; maxMembers: number; genderCounts: Record<Gender, number> };
export type TripGroup = { memberCount: number; pendingCount: number };

// People in each group trip (host included) and requests waiting, for many trips in one query.
export async function groupCounts(prisma: Pick<PrismaService, 'tripMember'>, tripIds: string[]) {
  const rows = await prisma.tripMember.groupBy({
    by: ['tripId', 'status'],
    where: { tripId: { in: tripIds }, status: { in: ['MEMBER', 'PENDING'] } },
    _count: { _all: true },
  });
  const counts = new Map<string, TripGroup>(tripIds.map((id) => [id, { memberCount: 0, pendingCount: 0 }]));
  for (const row of rows) {
    const group = counts.get(row.tripId)!;
    if (row.status === 'MEMBER') group.memberCount = row._count._all;
    else group.pendingCount = row._count._all;
  }
  return counts;
}

// What a deck card shows of a group: how many people, and the mix by gender as counts only, never who.
export async function groupCards(prisma: Pick<PrismaService, 'tripMember'>, tripIds: string[]) {
  const members = await prisma.tripMember.findMany({
    where: { tripId: { in: tripIds }, status: 'MEMBER' },
    select: { tripId: true, user: { select: { gender: true } } },
  });
  const cards = new Map<string, GroupCard>(
    tripIds.map((id) => [id, { memberCount: 0, maxMembers: MAX_GROUP_MEMBERS, genderCounts: { FEMALE: 0, MALE: 0, OTHER: 0 } }]),
  );
  for (const { tripId, user } of members) {
    const card = cards.get(tripId)!;
    card.memberCount += 1;
    if (user.gender) card.genderCounts[user.gender] += 1;
  }
  return cards;
}
