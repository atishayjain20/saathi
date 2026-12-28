import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { City, Gender, Prisma, Trip } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { firstName, PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { Rating, ReviewsService } from '../reviews/reviews.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { isProfileComplete } from '../users/user-view';
import { isDemoPhone } from '../common/demo';
import { addDays, daysBetween, startOfTodayIST, toDate, todayIST } from './dates';
import { CreateTripDto, DeckQueryDto, SwipeDto } from './dto';
import { deckWhere } from './matching';

const MAX_OPEN_TRIPS = 10;
const MAX_SPAN_DAYS = 30;
const MAX_DAYS_AHEAD = 365;
const PAGE_SIZE = 20;
const MINE_LIMIT = 100;
const MAX_LIKES_PER_DAY = 20;
const cardInclude = { sourceCity: true, destCity: true, owner: { include: { homeCity: true } } } satisfies Prisma.TripInclude;
// requireCompleteProfile has checked the gender, which is why deckWhere may take it as set.
type DeckViewer = { id: string; gender: Gender };

const cityView = (city: City) => ({ id: city.id, name: city.name, state: city.state });
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

type TripWithCities = Trip & { sourceCity: City; destCity: City };

@Injectable()
export class TripsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
    private readonly reviews: ReviewsService,
  ) {}

  async create(userId: string, dto: CreateTripDto) {
    await this.requireCompleteProfile(userId);
    this.validateDates(dto);
    if (dto.sourceCityId === dto.destCityId) throw new BadRequestException('Source and destination must differ');
    const cities = await this.prisma.city.count({ where: { id: { in: [dto.sourceCityId, dto.destCityId] } } });
    if (cities !== 2) throw new BadRequestException('Unknown city');

    // The lock makes "count, then create" atomic per user, so parallel posts cannot pass the limit.
    const trip = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      // Trips that already ended do not use up a slot.
      const open = await tx.trip.count({
        where: { ownerId: userId, status: 'OPEN', dateTo: { gte: toDate(todayIST()) } },
      });
      if (open >= MAX_OPEN_TRIPS) throw new ConflictException(`You can have at most ${MAX_OPEN_TRIPS} open trips`);

      return tx.trip.create({
        data: {
          ownerId: userId,
          sourceCityId: dto.sourceCityId,
          destCityId: dto.destCityId,
          dateFrom: toDate(dto.dateFrom),
          dateTo: toDate(dto.dateTo),
          mode: dto.mode,
          lookingFor: dto.lookingFor,
          note: dto.note?.trim() || null,
        },
        include: { sourceCity: true, destCity: true },
      });
    });
    return this.toTripView(trip);
  }

  async mine(userId: string) {
    const trips = await this.prisma.trip.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      take: MINE_LIMIT,
      include: { sourceCity: true, destCity: true },
    });
    return trips.map((trip) => this.toTripView(trip));
  }

  async close(userId: string, tripId: string) {
    const closed = await this.prisma.trip.updateMany({ where: { id: tripId, ownerId: userId }, data: { status: 'CLOSED' } });
    if (closed.count === 0) throw new NotFoundException('Trip not found');
  }

  async deck(userId: string, tripId: string, query: DeckQueryDto) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.requireOpenOwnTrip(userId, tripId);

    // Keyset paging: swiped cards leave the deck, so page numbers would skip cards.
    const cursorFilter: Prisma.TripWhereInput[] = [];
    if (query.after) {
      const cursor = await this.prisma.trip.findFirst({ where: { id: query.after }, select: { id: true, dateFrom: true } });
      if (!cursor) throw new BadRequestException('Unknown trip');
      cursorFilter.push({ OR: [{ dateFrom: { gt: cursor.dateFrom } }, { dateFrom: cursor.dateFrom, id: { gt: cursor.id } }] });
    }
    const rows = await this.prisma.trip.findMany({
      where: {
        ...deckWhere(myTrip, me as DeckViewer),
        swipesReceived: { none: { tripId: myTrip.id } },
        ...(cursorFilter.length && { AND: cursorFilter }),
      },
      include: cardInclude,
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: PAGE_SIZE + 1,
    });
    const page = rows.slice(0, PAGE_SIZE);
    const ratings = await this.reviews.ratingsFor(page.map((trip) => trip.ownerId));
    return { items: await Promise.all(page.map((trip) => this.toCard(trip, ratings.get(trip.ownerId) ?? null))), hasMore: rows.length > PAGE_SIZE };
  }

  async swipe(userId: string, tripId: string, dto: SwipeDto) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.requireOpenOwnTrip(userId, tripId);
    const like = dto.action === 'LIKE';
    if (like && me.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before liking');

    const outcome = await this.prisma.$transaction(async (tx) => {
      if (like) {
        // The locks make "count, then create" and "look for the other like, then match" atomic.
        // Always the user lock first, then the pair lock (a PASS takes none), so two swipes cannot wait on each other in a cycle.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`likes:${userId}`}))`;
        const likedToday = await tx.swipe.count({
          where: { action: 'LIKE', trip: { ownerId: userId }, createdAt: { gte: startOfTodayIST() } },
        });
        if (likedToday >= MAX_LIKES_PER_DAY) throw new HttpException('You have liked too many trips today', HttpStatus.TOO_MANY_REQUESTS);
        const [first, second] = [myTrip.id, dto.targetTripId].sort();
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`pair:${first}:${second}`}))`;
      }
      // The same deck rule as the listing, checked again under the lock with current trips, genders, bans and blocks.
      // Anything outside it is a 404, so a hidden trip is not revealed.
      const target = await tx.trip.findFirst({
        where: { id: dto.targetTripId, ...deckWhere(myTrip, me as DeckViewer) },
        include: { owner: { select: { verificationStatus: true, phone: true } } },
      });
      if (!target) throw new NotFoundException('Trip not found');

      const created = await tx.swipe.createMany({
        data: [{ tripId: myTrip.id, targetTripId: target.id, action: dto.action }],
        skipDuplicates: true,
      });
      if (created.count === 0) throw new ConflictException('You already swiped this trip');
      if (!like) return { matched: false as const };

      // Demo travellers like everyone back.
      const isDemo = isDemoPhone(target.owner.phone);
      const reverse = isDemo ? null : await tx.swipe.findUnique({ where: { tripId_targetTripId: { tripId: target.id, targetTripId: myTrip.id } } });
      // A one-sided like stays silent: the answer is the same as for a PASS.
      if (!isDemo && (reverse?.action !== 'LIKE' || target.owner.verificationStatus !== 'APPROVED')) return { matched: false as const };

      // The person whose like completes the match is "from"; the trip is the one they liked.
      const request = await tx.request.create({ data: { tripId: target.id, fromUserId: userId, toUserId: target.ownerId, status: 'ACCEPTED' } });
      await tx.notification.createMany({
        data: [userId, target.ownerId].map((id) => ({ userId: id, type: 'MATCH' as const, requestId: request.id })),
      });
      return { matched: true as const, requestId: request.id, otherUserId: target.ownerId };
    });

    if (!outcome.matched) return { matched: false };
    this.realtime.emit([userId, outcome.otherUserId], 'notification', { type: 'MATCH', requestId: outcome.requestId });
    // Only the other person: the swiper is looking at the match screen.
    this.push.notify([outcome.otherUserId], {
      title: 'New match on Saathi',
      body: `You matched with ${firstName(me.name)}. Say hello!`,
      url: `chat/${outcome.requestId}`,
      tag: `match-${outcome.requestId}`,
    });
    return { matched: true, requestId: outcome.requestId };
  }

  async undoPass(userId: string, tripId: string) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.prisma.trip.findFirst({ where: { id: tripId, ownerId: userId } });
    if (!myTrip) throw new NotFoundException('Trip not found');

    const last = await this.prisma.swipe.findFirst({ where: { tripId, action: 'PASS' }, orderBy: { createdAt: 'desc' }, select: { targetTripId: true } });
    // A parallel undo may have taken it already: the delete count says who won.
    const removed = last && (await this.prisma.swipe.deleteMany({ where: { tripId, targetTripId: last.targetTripId, action: 'PASS' } }));
    if (!last || removed?.count === 0) throw new ConflictException('Nothing to undo');

    // The card comes back only if it is still in the deck (it may have been closed or blocked since).
    const card = await this.prisma.trip.findFirst({
      where: { id: last.targetTripId, ...deckWhere(myTrip, me as DeckViewer) },
      include: cardInclude,
    });
    const ratings = card ? await this.reviews.ratingsFor([card.ownerId]) : null;
    return { item: card && (await this.toCard(card, ratings?.get(card.ownerId) ?? null)) };
  }

  private async requireOpenOwnTrip(userId: string, tripId: string) {
    const trip = await this.prisma.trip.findFirst({ where: { id: tripId, ownerId: userId } });
    if (!trip) throw new NotFoundException('Trip not found');
    if (trip.status !== 'OPEN' || isoDate(trip.dateTo) < todayIST()) throw new BadRequestException('This trip is no longer open');
    return trip;
  }

  // Never add phone or any swipe information here: numbers are shared only per match.
  private async toCard(trip: Prisma.TripGetPayload<{ include: typeof cardInclude }>, rating: Rating | null) {
    return {
      id: trip.id,
      sourceCity: cityView(trip.sourceCity),
      destCity: cityView(trip.destCity),
      dateFrom: isoDate(trip.dateFrom),
      dateTo: isoDate(trip.dateTo),
      mode: trip.mode,
      lookingFor: trip.lookingFor,
      note: trip.note,
      owner: {
        id: trip.owner.id,
        name: trip.owner.name,
        age: trip.owner.dob ? ageOn(trip.owner.dob) : null,
        gender: trip.owner.gender,
        homeCity: trip.owner.homeCity && cityView(trip.owner.homeCity),
        languages: trip.owner.languages,
        bio: trip.owner.bio,
        photoUrl: await this.storage.createViewUrl(trip.owner.photoKey, trip.owner.photoEtag),
        verified: trip.owner.verificationStatus === 'APPROVED',
        rating,
      },
    };
  }

  private async requireCompleteProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (!isProfileComplete(user)) throw new ForbiddenException('Complete your profile first');
    return user;
  }

  private validateDates({ dateFrom, dateTo }: CreateTripDto) {
    const today = todayIST();
    if (dateFrom < today) throw new BadRequestException('dateFrom cannot be in the past');
    if (dateTo < dateFrom) throw new BadRequestException('dateTo must not be before dateFrom');
    if (daysBetween(dateFrom, dateTo) > MAX_SPAN_DAYS) throw new BadRequestException(`A trip can span at most ${MAX_SPAN_DAYS} days`);
    if (dateFrom > addDays(today, MAX_DAYS_AHEAD)) throw new BadRequestException(`dateFrom can be at most ${MAX_DAYS_AHEAD} days ahead`);
  }

  private toTripView(trip: TripWithCities) {
    return {
      id: trip.id,
      sourceCity: cityView(trip.sourceCity),
      destCity: cityView(trip.destCity),
      dateFrom: isoDate(trip.dateFrom),
      dateTo: isoDate(trip.dateTo),
      mode: trip.mode,
      lookingFor: trip.lookingFor,
      note: trip.note,
      status: trip.status,
      createdAt: trip.createdAt.toISOString(),
    };
  }
}
