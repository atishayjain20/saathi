import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PlanItem, Prisma, TripStatus } from '@prisma/client';
import { isBlockedBetween } from '../blocks/block-filter';
import { GroupsService } from '../groups/groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { RequestsService } from '../requests/requests.service';
import { CreatePlanItemDto, UpdatePlanItemDto } from './dto';

export const MAX_ITEMS = 200;
export const MAX_PER_DAY = 20;

// A plan belongs to one match or one group trip.
type Scope = { requestId: string } | { tripId: string };
type Db = Prisma.TransactionClient | PrismaService;
type Access = { participants: string[]; readOnlyReason: string | null };

const itineraryOnly = 'day, time and note are for itinerary entries';
const checklistOnly = 'done and assignee are for checklist items';

@Injectable()
export class PlanService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly requests: RequestsService,
    private readonly groups: GroupsService,
    private readonly realtime: RealtimeService,
  ) {}

  // Anyone who may open the plan can read it, read-only once the match or group has ended.
  async list(userId: string, scope: Scope) {
    const { participants, readOnlyReason } = await this.access(this.prisma, userId, scope);
    const items = await this.prisma.planItem.findMany({ where: scope, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    return { readOnly: readOnlyReason !== null, items: items.map((item) => view(item, participants)) };
  }

  create(userId: string, scope: Scope, dto: CreatePlanItemDto) {
    return this.write(userId, scope, async (tx, participants) => {
      const itinerary = dto.kind === 'ITINERARY';
      if (itinerary && dto.assigneeId !== undefined) throw new BadRequestException(checklistOnly);
      if (!itinerary && (dto.day !== undefined || dto.time !== undefined || dto.note !== undefined)) throw new BadRequestException(itineraryOnly);
      if (itinerary && dto.day === undefined) throw new BadRequestException('Choose a day for this entry');
      assertParticipant(participants, dto.assigneeId);

      if ((await tx.planItem.count({ where: scope })) >= MAX_ITEMS) throw new ConflictException(`This plan is full (${MAX_ITEMS} items)`);
      if (dto.day !== undefined) await assertDayHasRoom(tx, scope, dto.day);
      const created = await tx.planItem.create({
        data: { ...scope, kind: dto.kind, text: dto.text, assigneeId: dto.assigneeId, day: dto.day, time: dto.time, note: dto.note || null, authorId: userId },
      });
      return view(created, participants);
    });
  }

  // Only the fields sent change; an explicit null clears assigneeId, time and note (undefined is "leave as it is" to Prisma).
  update(userId: string, scope: Scope, itemId: string, dto: UpdatePlanItemDto) {
    return this.write(userId, scope, async (tx, participants) => {
      const item = await tx.planItem.findFirst({ where: { id: itemId, ...scope } });
      if (!item) throw new NotFoundException('This item was deleted');
      if (item.kind === 'CHECKLIST' && (dto.day !== undefined || dto.time !== undefined || dto.note !== undefined)) throw new BadRequestException(itineraryOnly);
      if (item.kind === 'ITINERARY' && (dto.done !== undefined || dto.assigneeId !== undefined)) throw new BadRequestException(checklistOnly);
      assertParticipant(participants, dto.assigneeId);
      if (dto.day !== undefined && dto.day !== item.day) await assertDayHasRoom(tx, scope, dto.day);

      const writesWords = dto.text !== undefined;
      const updated = await tx.planItem.update({
        where: { id: item.id },
        data: {
          text: dto.text,
          done: dto.done,
          assigneeId: dto.assigneeId,
          day: dto.day,
          time: dto.time,
          note: dto.note === '' ? null : dto.note,
          // The author is whoever last wrote the text (not a time, note or tick), so deleting an account removes only text that person wrote.
          authorId: writesWords ? userId : undefined,
        },
      });
      return view(updated, participants);
    });
  }

  // Repeating a delete is safe: an item that is already gone is not an error.
  remove(userId: string, scope: Scope, itemId: string) {
    return this.write(userId, scope, async (tx) => {
      await tx.planItem.deleteMany({ where: { id: itemId, ...scope } });
    });
  }

  // Every write runs under the plan lock, so "count, then create" is safe and two writes to one plan have an order (the later commit wins per field).
  // The people hear about it after the commit: a thin event, no text, no push and no chat line.
  private async write<T>(userId: string, scope: Scope, run: (tx: Prisma.TransactionClient, participants: string[]) => Promise<T>): Promise<T> {
    const { result, participants } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`plan:${'requestId' in scope ? scope.requestId : scope.tripId}`}))`;
      const { participants, readOnlyReason } = await this.access(tx, userId, scope);
      if (readOnlyReason) throw new ForbiddenException(readOnlyReason);
      return { result: await run(tx, participants), participants };
    });
    this.realtime.emit(participants, 'plan-updated', { requestId: 'requestId' in scope ? scope.requestId : null, tripId: 'tripId' in scope ? scope.tripId : null });
    return result;
  }

  // The people who may open this plan, or the same 404 the chat gives everyone else.
  private async access(db: Db, userId: string, scope: Scope): Promise<Access> {
    if ('requestId' in scope) {
      const request = await this.requests.load(userId, scope.requestId, db);
      // A block closes the plan for both people, ended match or not.
      if (await isBlockedBetween(db, request.fromUserId, request.toUserId)) throw new NotFoundException('Request not found');
      return {
        // A deleted account is no longer someone to assign to (group members who delete their account are LEFT, so the group needs no such filter).
        participants: [request.fromUser, request.toUser].filter((person) => !person.deletedAt).map((person) => person.id),
        readOnlyReason: request.status === 'CANCELLED' ? 'This plan is read-only because the match ended' : null,
      };
    }
    // Someone who left or was removed has no MEMBER row, so they lose access completely.
    const row = await this.groups.requireMember(db, userId, scope.tripId);
    const members = await db.tripMember.findMany({ where: { tripId: scope.tripId, status: 'MEMBER' }, select: { userId: true } });
    return {
      participants: members.map((member) => member.userId),
      readOnlyReason: row.trip.status === TripStatus.CLOSED ? 'This plan is read-only because the group ended' : null,
    };
  }
}

function assertParticipant(participants: string[], assigneeId: string | null | undefined) {
  if (assigneeId && !participants.includes(assigneeId)) throw new BadRequestException('Choose someone in this chat');
}

async function assertDayHasRoom(tx: Prisma.TransactionClient, scope: Scope, day: number) {
  if ((await tx.planItem.count({ where: { ...scope, kind: 'ITINERARY', day } })) >= MAX_PER_DAY) throw new ConflictException(`Day ${day} is full (${MAX_PER_DAY} entries)`);
}

// An assignee who is no longer in the chat or group reads as nobody.
const view = (item: PlanItem, participants: string[]) => ({
  id: item.id,
  kind: item.kind,
  text: item.text,
  done: item.done,
  assigneeId: item.assigneeId && participants.includes(item.assigneeId) ? item.assigneeId : null,
  day: item.day,
  time: item.time,
  note: item.note,
  createdAt: item.createdAt.toISOString(),
  updatedAt: item.updatedAt.toISOString(),
});
