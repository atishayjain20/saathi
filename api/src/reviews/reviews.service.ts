import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { isBlockedBetween } from '../blocks/block-filter';
import { containsContactDetails } from '../common/contact';
import { isDemoPhone } from '../common/demo';
import { PrismaService } from '../prisma/prisma.service';
import { addDays, todayIST } from '../trips/dates';
import { CreateReviewDto } from './dto';

// Days after the trip's end date during which a trip can still be rated.
export const REVIEW_WINDOW_DAYS = 14;
// A profile shows its average only from this many counted ratings.
export const MIN_REVIEWS_SHOWN = 3;

export type Rating = { average: number; count: number };

type Person = { phone: string | null; deletedAt: Date | null; bannedAt: Date | null };
type RatableRequest = {
  id: string;
  status: string;
  fromUserId: string;
  toUserId: string;
  fromUser: Person;
  toUser: Person;
  trip: { dateTo: Date };
};

const REFUSALS = {
  closed: 'This chat is closed',
  person: 'This traveller cannot be reviewed',
  early: 'You can review this trip after it ends',
  late: 'Reviews for this trip have closed',
} as const;

// The rules of a review that depend on the request alone, in the order their answers are given. null means all hold.
function refusal(request: RatableRequest, viewerId: string, now: Date): keyof typeof REFUSALS | null {
  if (request.status !== 'ACCEPTED') return 'closed';
  const other = request.fromUserId === viewerId ? request.toUser : request.fromUser;
  if (isDemoPhone(other.phone) || other.deletedAt || other.bannedAt) return 'person';
  const end = request.trip.dateTo.toISOString().slice(0, 10);
  const today = todayIST(now);
  if (today <= end) return 'early';
  if (today > addDays(end, REVIEW_WINDOW_DAYS)) return 'late';
  return null;
}

@Injectable()
export class ReviewsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(userId: string, requestId: string, dto: CreateReviewDto, now = new Date()) {
    const comment = dto.comment || null;
    if (comment && containsContactDetails(comment)) {
      throw new BadRequestException('Comments cannot include phone numbers, links or social media handles');
    }
    // Participants only; a stranger or a block either way gets the same 404 as every other request route.
    const request = await this.prisma.request.findFirst({
      where: { id: requestId, OR: [{ fromUserId: userId }, { toUserId: userId }] },
      include: {
        trip: { select: { dateTo: true } },
        fromUser: { select: { phone: true, deletedAt: true, bannedAt: true } },
        toUser: { select: { phone: true, deletedAt: true, bannedAt: true } },
      },
    });
    if (!request || (await isBlockedBetween(this.prisma, request.fromUserId, request.toUserId))) throw new NotFoundException('Request not found');
    const refused = refusal(request, userId, now);
    if (refused) throw new ForbiddenException(REFUSALS[refused]);
    if (!(await this.bothChatted([request])).has(request.id)) throw new ForbiddenException('You can review only people you chatted with');

    // The unique (request, reviewer) pair decides a double submit: of two parallel posts only one creates a row.
    const revieweeId = request.fromUserId === userId ? request.toUserId : request.fromUserId;
    const created = await this.prisma.review.createMany({
      data: [{ requestId, reviewerId: userId, revieweeId, stars: dto.stars, comment }],
      skipDuplicates: true,
    });
    if (created.count === 0) throw new ConflictException('You have already reviewed this trip');
    return { stars: dto.stars };
  }

  // For each request: may this user rate the other person now, and what did they give. One answer per request id.
  async statesFor(userId: string, requests: RatableRequest[], now = new Date()) {
    if (requests.length === 0) return new Map<string, { canReview: boolean; myReviewStars: number | null }>();
    const mine = await this.prisma.review.findMany({
      where: { reviewerId: userId, requestId: { in: requests.map((request) => request.id) } },
      select: { requestId: true, stars: true },
    });
    const starsByRequest = new Map(mine.map((review) => [review.requestId, review.stars]));
    const open = requests.filter((request) => refusal(request, userId, now) === null && !starsByRequest.has(request.id));
    const chatted = await this.bothChatted(open);
    return new Map(
      requests.map((request) => [request.id, { canReview: chatted.has(request.id), myReviewStars: starsByRequest.get(request.id) ?? null }]),
    );
  }

  // The average and count a profile may show: reviews that count (3.2 of the design), only from MIN_REVIEWS_SHOWN of them.
  // Users below the threshold are missing from the map.
  async ratingsFor(userIds: string[], now = new Date()) {
    if (userIds.length === 0) return new Map<string, Rating>();
    const windowClosedBefore = addDays(todayIST(now), -REVIEW_WINDOW_DAYS);
    // A review counts when it is not hidden, its author is not banned, and either the other person rated back or the window is closed.
    // Only the newest review of each author counts, so one friend matching on many trips cannot stack ratings.
    const rows = await this.prisma.$queryRaw<{ revieweeId: string; average: number; count: number }[]>`
      SELECT "revieweeId", avg(stars)::float AS average, count(*)::int AS count FROM (
        SELECT DISTINCT ON (r."reviewerId", r."revieweeId") r."revieweeId", r.stars
        FROM "Review" r
        JOIN "Request" q ON q.id = r."requestId"
        JOIN "Trip" t ON t.id = q."tripId"
        JOIN "User" a ON a.id = r."reviewerId"
        JOIN "User" e ON e.id = r."revieweeId"
        WHERE r."revieweeId" = ANY(${userIds}::text[]) AND r."hiddenAt" IS NULL AND a."bannedAt" IS NULL AND e."deletedAt" IS NULL
          AND (t."dateTo" < ${windowClosedBefore}::date
               OR EXISTS (SELECT 1 FROM "Review" o WHERE o."requestId" = r."requestId" AND o."reviewerId" = r."revieweeId"))
        ORDER BY r."reviewerId", r."revieweeId", r."createdAt" DESC
      ) latest GROUP BY "revieweeId"`;
    return new Map(
      rows.filter((row) => row.count >= MIN_REVIEWS_SHOWN).map((row) => [row.revieweeId, { average: Math.round(row.average * 10) / 10, count: row.count }]),
    );
  }

  // Ids of the requests where both people sent at least one message.
  private async bothChatted(requests: RatableRequest[]) {
    if (requests.length === 0) return new Set<string>();
    const senders = await this.prisma.message.groupBy({ by: ['requestId', 'senderId'], where: { requestId: { in: requests.map((request) => request.id) } } });
    const sent = new Set(senders.map((row) => `${row.requestId}:${row.senderId}`));
    return new Set(requests.filter((request) => sent.has(`${request.id}:${request.fromUserId}`) && sent.has(`${request.id}:${request.toUserId}`)).map((request) => request.id));
  }
}
