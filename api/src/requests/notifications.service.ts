import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';

const LIST_LIMIT = 50;

// Notifications of requests whose two sides have not blocked each other.
const ofVisibleRequests = (userId: string): Prisma.NotificationWhereInput => ({
  userId,
  request: {
    OR: [
      { fromUserId: userId, toUser: notBlockedWith(userId) },
      { toUserId: userId, fromUser: notBlockedWith(userId) },
    ],
  },
});

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const where = ofVisibleRequests(userId);
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_LIMIT,
        include: { request: { include: { fromUser: { select: { id: true, name: true } }, toUser: { select: { id: true, name: true } } } } },
      }),
      this.prisma.notification.count({ where: { ...where, read: false } }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        type: row.type,
        requestId: row.requestId,
        read: row.read,
        createdAt: row.createdAt.toISOString(),
        otherUser: row.request.fromUserId === userId ? row.request.toUser : row.request.fromUser,
      })),
      unreadCount,
    };
  }

  async readAll(userId: string) {
    await this.prisma.notification.updateMany({ where: { userId, read: false }, data: { read: true } });
  }
}
