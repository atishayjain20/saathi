import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// Matches users who have no block with `userId` in either direction. Shared by search, request lists and notifications.
export const notBlockedWith = (userId: string): Prisma.UserWhereInput => ({
  blocksMade: { none: { blockedId: userId } },
  blocksReceived: { none: { blockerId: userId } },
});

export async function isBlockedBetween(prisma: Pick<PrismaService, 'block'>, a: string, b: string) {
  const blocks = await prisma.block.count({
    where: {
      OR: [
        { blockerId: a, blockedId: b },
        { blockerId: b, blockedId: a },
      ],
    },
  });
  return blocks > 0;
}
