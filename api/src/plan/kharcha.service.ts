import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateExpenseDto, CreateSettlementDto, UpdateExpenseDto } from './kharcha.dto';
import { PlanService, Scope } from './plan.service';
import { balancesOf, suggestionsFor } from './settle-up';

export const MAX_EXPENSES = 200;
export const MAX_SETTLEMENTS = 200;

type Db = Prisma.TransactionClient | PrismaService;

export const scopeId = (scope: Scope) => ('requestId' in scope ? scope.requestId : scope.tripId);

// Expenses and who-owes-whom for one match or one group trip. It reuses the plan's access rules (who may open it, block, leave, ended).
// Money moves outside the app: a settlement only records that a suggested payment was made.
@Injectable()
export class KharchaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plan: PlanService,
    private readonly realtime: RealtimeService,
  ) {}

  async get(userId: string, scope: Scope) {
    const { participants, readOnlyReason } = await this.plan.access(this.prisma, userId, scope);
    const { expenses, settlements, net, suggestions } = await ledger(this.prisma, scope);

    const ids = new Set([...participants, ...expenses.flatMap((e) => [e.payerId, ...e.sharerIds]), ...settlements.flatMap((s) => [s.fromUserId, s.toUserId, s.createdById])]);
    const named = await this.prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, deletedAt: true } });
    return {
      ended: readOnlyReason !== null,
      people: named.map((person) => ({ id: person.id, name: person.name, deleted: person.deletedAt !== null, current: participants.includes(person.id) })),
      expenses: expenses.map((e) => ({ id: e.id, payerId: e.payerId, description: e.description, amountPaise: e.amountPaise, sharerIds: e.sharerIds, createdAt: e.createdAt.toISOString() })),
      settlements: settlements.map((s) => ({ id: s.id, fromUserId: s.fromUserId, toUserId: s.toUserId, amountPaise: s.amountPaise, createdById: s.createdById, createdAt: s.createdAt.toISOString() })),
      balances: [...net].map(([id, netPaise]) => ({ userId: id, netPaise })),
      suggestions,
    };
  }

  createExpense(userId: string, scope: Scope, dto: CreateExpenseDto) {
    return this.write(userId, scope, false, async (tx, participants) => {
      assertParticipants(participants, dto.sharerIds);
      if ((await tx.expense.count({ where: scope })) >= MAX_EXPENSES) throw new ConflictException(`Kharcha is full (${MAX_EXPENSES} expenses)`);
      const created = await tx.expense.create({
        data: { ...scope, payerId: userId, description: dto.description, amountPaise: dto.amountPaise, sharerIds: [...dto.sharerIds].sort() },
      });
      return expenseView(created);
    });
  }

  updateExpense(userId: string, scope: Scope, expenseId: string, dto: UpdateExpenseDto) {
    return this.write(userId, scope, false, async (tx, participants) => {
      const expense = await tx.expense.findFirst({ where: { id: expenseId, ...scope } });
      if (!expense) throw new NotFoundException('This expense was deleted');
      if (expense.payerId !== userId) throw new ForbiddenException('Only the person who added this expense can change it');
      // Someone already on the expense may stay on it after leaving; a new sharer must be in the chat now.
      if (dto.sharerIds) assertParticipants(participants, dto.sharerIds.filter((id) => !expense.sharerIds.includes(id)));
      const updated = await tx.expense.update({
        where: { id: expense.id },
        data: { description: dto.description, amountPaise: dto.amountPaise, sharerIds: dto.sharerIds && [...dto.sharerIds].sort() },
      });
      return expenseView(updated);
    });
  }

  // Repeating a delete is safe: an expense that is already gone is not an error.
  deleteExpense(userId: string, scope: Scope, expenseId: string) {
    return this.write(userId, scope, false, async (tx) => {
      const expense = await tx.expense.findFirst({ where: { id: expenseId, ...scope } });
      if (!expense) return;
      if (expense.payerId !== userId) throw new ForbiddenException('Only the person who added this expense can change it');
      await tx.expense.delete({ where: { id: expense.id } });
    });
  }

  // Only a payment the server suggests right now (recomputed under the lock) can be marked, so two people marking one payment cannot both win.
  markPaid(userId: string, scope: Scope, dto: CreateSettlementDto) {
    return this.write(userId, scope, true, async (tx) => {
      if (userId !== dto.fromUserId && userId !== dto.toUserId) throw new ForbiddenException('Only the two people in this payment can mark it paid');
      const { suggestions } = await ledger(tx, scope);
      const suggested = suggestions.some((s) => s.fromUserId === dto.fromUserId && s.toUserId === dto.toUserId && s.amountPaise === dto.amountPaise);
      if (!suggested) throw new ConflictException('Balances changed. Refresh and try again.');
      if ((await tx.settlement.count({ where: scope })) >= MAX_SETTLEMENTS) throw new ConflictException(`Kharcha is full (${MAX_SETTLEMENTS} payments)`);
      const created = await tx.settlement.create({ data: { ...scope, fromUserId: dto.fromUserId, toUserId: dto.toUserId, amountPaise: dto.amountPaise, createdById: userId } });
      return { id: created.id, fromUserId: created.fromUserId, toUserId: created.toUserId, amountPaise: created.amountPaise, createdById: created.createdById, createdAt: created.createdAt.toISOString() };
    });
  }

  undoPaid(userId: string, scope: Scope, settlementId: string) {
    return this.write(userId, scope, true, async (tx) => {
      const settlement = await tx.settlement.findFirst({ where: { id: settlementId, ...scope } });
      if (!settlement) return;
      if (settlement.createdById !== userId) throw new ForbiddenException('Only the person who marked this payment can undo it');
      await tx.settlement.delete({ where: { id: settlement.id } });
    });
  }

  // Every write runs under the Kharcha lock, so "count, then create" and "suggest, then settle" are safe. The people hear about it after the commit:
  // a thin event, no push and no chat line. Marking and undoing a payment stay open after the match or group ended; expense writes do not.
  private async write<T>(userId: string, scope: Scope, allowEnded: boolean, run: (tx: Prisma.TransactionClient, participants: string[]) => Promise<T>): Promise<T> {
    const { result, participants } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`kharcha:${scopeId(scope)}`}))`;
      const { participants, readOnlyReason } = await this.plan.access(tx, userId, scope);
      if (readOnlyReason && !allowEnded) throw new ForbiddenException(`Expenses can't change because the ${'requestId' in scope ? 'match' : 'group'} ended`);
      return { result: await run(tx, participants), participants };
    });
    this.realtime.emit(participants, 'kharcha-updated', { requestId: 'requestId' in scope ? scope.requestId : null, tripId: 'tripId' in scope ? scope.tripId : null });
    return result;
  }
}

async function ledger(db: Db, scope: Scope) {
  const expenses = await db.expense.findMany({ where: scope, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const settlements = await db.settlement.findMany({ where: scope, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
  const net = balancesOf(expenses, settlements);
  return { expenses, settlements, net, suggestions: suggestionsFor(net) };
}

function assertParticipants(participants: string[], ids: string[]) {
  if (ids.some((id) => !participants.includes(id))) throw new BadRequestException('Choose people in this chat');
}

const expenseView = (e: { id: string; payerId: string; description: string; amountPaise: number; sharerIds: string[]; createdAt: Date }) => ({
  id: e.id,
  payerId: e.payerId,
  description: e.description,
  amountPaise: e.amountPaise,
  sharerIds: e.sharerIds,
  createdAt: e.createdAt.toISOString(),
});
