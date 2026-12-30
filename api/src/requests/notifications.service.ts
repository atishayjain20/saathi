import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { notBlockedWith } from '../blocks/block-filter';
import { PrismaService } from '../prisma/prisma.service';
import { ownerVisibleTo } from '../trips/matching';

const LIST_LIMIT = 50;

interface NotificationItem {
  id: string;
  type: NotificationType;
  read: boolean;
  createdAt: string;
  otherUser: { id: string; name: string | null };
  requestId: string | null;
  tripId: string | null;
  trip: { destCity: string; dateFrom: string; dateTo: string } | null;
}

const toDay = (date: Date) => date.toISOString().slice(0, 10);

// Notifications of requests whose two sides have not blocked each other, and new travellers whose owner is still visible to me
// (a later block, ban or deletion hides the item).
const visible = (userId: string): Prisma.NotificationWhereInput => ({
  userId,
  OR: [
    {
      request: {
        OR: [
          { fromUserId: userId, toUser: notBlockedWith(userId) },
          { toUserId: userId, fromUser: notBlockedWith(userId) },
        ],
      },
    },
    // Hidden once the poster closes their trip, like the deck.
    { type: 'NEW_TRAVELLER', targetTrip: { status: 'OPEN', owner: ownerVisibleTo(userId) } },
  ],
});

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string) {
    const where = visible(userId);
    const [rows, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: LIST_LIMIT,
        include: {
          request: { include: { fromUser: { select: { id: true, name: true } }, toUser: { select: { id: true, name: true } } } },
          targetTrip: { include: { destCity: true, owner: { select: { id: true, name: true } } } },
        },
      }),
      this.prisma.notification.count({ where: { ...where, read: false } }),
    ]);
    // A MATCH or MESSAGE item has a request; a new-traveller item has the new trip. The filter above lets nothing else through.
    const items = rows.flatMap<NotificationItem>((row) => {
      const item = { id: row.id, type: row.type, read: row.read, createdAt: row.createdAt.toISOString() };
      if (row.request) {
        return [{ ...item, requestId: row.request.id, otherUser: row.request.fromUserId === userId ? row.request.toUser : row.request.fromUser, tripId: null, trip: null }];
      }
      if (row.targetTrip) {
        const { destCity, dateFrom, dateTo, owner } = row.targetTrip;
        return [{ ...item, requestId: null, otherUser: owner, tripId: row.tripId, trip: { destCity: destCity.name, dateFrom: toDay(dateFrom), dateTo: toDay(dateTo) } }];
      }
      return [];
    });
    return { items, unreadCount };
  }

  async readAll(userId: string) {
    await this.prisma.notification.updateMany({ where: { userId, read: false }, data: { read: true } });
  }
}
