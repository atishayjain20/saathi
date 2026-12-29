import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { announceGroupChanges, endBlockedMemberships } from '../groups/group-lifecycle';
import { announceEnded, endShares } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { StorageService } from '../storage/storage.service';

const LIST_LIMIT = 100;

@Injectable()
export class BlocksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
  ) {}

  async block(blockerId: string, blockedId: string) {
    if (blockerId === blockedId) throw new BadRequestException('You cannot block yourself');
    const target = await this.prisma.user.findUnique({ where: { id: blockedId }, select: { id: true, deletedAt: true } });
    if (!target || target.deletedAt) throw new NotFoundException('User not found');

    const { cancelled, groups, ended } = await this.prisma.$transaction(async (tx) => {
      await tx.block.createMany({ data: [{ blockerId, blockedId }], skipDuplicates: true });
      const groups = await endBlockedMemberships(tx, blockerId, blockedId);
      const cancelled = await tx.request.updateManyAndReturn({
        where: {
          status: 'ACCEPTED',
          OR: [
            { fromUserId: blockerId, toUserId: blockedId },
            { fromUserId: blockedId, toUserId: blockerId },
          ],
        },
        data: { status: 'CANCELLED' },
        select: { id: true, fromUserId: true, toUserId: true },
      });
      // Live location shared in the cancelled matches, and by anyone who was just taken out of a group, ends with the block.
      const ended = await endShares(tx, {
        OR: [
          { audience: 'MATCH', requestId: { in: cancelled.map((request) => request.id) } },
          ...groups.map((change) => ({ audience: 'GROUP' as const, tripId: change.tripId, ownerId: change.userId })),
        ],
      });
      return { cancelled, groups, ended };
    });
    await announceEnded(this.prisma, this.realtime, ended);
    this.realtime.emitCancelled(cancelled);
    await announceGroupChanges(this.prisma, this.realtime, groups);
  }

  async unblock(blockerId: string, blockedId: string) {
    await this.prisma.block.deleteMany({ where: { blockerId, blockedId } });
  }

  async list(blockerId: string) {
    const blocks = await this.prisma.block.findMany({
      where: { blockerId, blocked: { deletedAt: null } },
      orderBy: { createdAt: 'desc' },
      take: LIST_LIMIT,
      include: { blocked: { select: { name: true, photoKey: true, photoEtag: true } } },
    });
    return Promise.all(
      blocks.map(async (block) => ({
        userId: block.blockedId,
        name: block.blocked.name,
        photoUrl: await this.storage.createViewUrl(block.blocked.photoKey, block.blocked.photoEtag),
        createdAt: block.createdAt.toISOString(),
      })),
    );
  }
}
