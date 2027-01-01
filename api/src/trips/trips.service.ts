import { randomBytes } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Inject, Injectable, Logger, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { City, DateFlex, Gender, Prisma, Trip, User } from '@prisma/client';
import { GroupCard, groupCards, groupCounts, MAX_GROUP_MEMBERS, TripGroup } from '../groups/group-counts';
import { announceGroupChanges, declinePending } from '../groups/group-lifecycle';
import { announceEnded, endShares } from '../location/location-lifecycle';
import { PrismaService } from '../prisma/prisma.service';
import { firstName, PushService } from '../push/push.service';
import { RealtimeService } from '../realtime/realtime.service';
import { Rating, ReviewsService } from '../reviews/reviews.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { isProfileComplete } from '../users/user-view';
import { isDemoPhone } from '../common/demo';
import { addDays, daysBetween, hasWeekend, shortDate, startOfTodayIST, toDate, todayIST } from './dates';
import { BrowseMemberQueryDto, BrowseQueryDto, CreateTripDto, DeckQueryDto, JoinRequestDto, SwipeDto, TrainTicketDto } from './dto';
import { ANONYMOUS_VIEWER, deckOrder, deckWhere, inCommon, lookingForAllows, ownerVisibleTo } from './matching';
import { CityPoint, distanceKm, nearbyCityIds } from './nearby';
import { cityView, ownerCard } from './owner-card';
import { PnrClient, PnrError } from './pnr/pnr-client';

const MAX_OPEN_TRIPS = 10;
const MAX_SPAN_DAYS = 30;
const MAX_FLEX_SPAN_DAYS = 92;
const MAX_DAYS_AHEAD = 365;
const PAGE_SIZE = 20;
// shortcut: ranks only the first 300 eligible trips by date; swiped cards leave the set, so later trips move in. Move the score into SQL when one destination's deck passes ~300 unswiped trips.
const RANK_LIMIT = 300;
const MINE_LIMIT = 100;
const MAX_LIKES_PER_DAY = 20;
const MAX_JOINS_PER_DAY = 10;
// Every provider call counts, because RailRadar counts every request except 401 and 403.
const MAX_TICKET_CHECKS_PER_DAY = 5;
// Above this many matching trips the rest get no notification; the new trip still shows in their deck.
const MAX_NEW_TRAVELLER_RECIPIENTS = 500;
// Pushes go out this many at a time, each batch awaited, so a big fan-out does not take every database connection.
const PUSH_BATCH_SIZE = 20;
// 16 random bytes in base64url.
const SHARE_TOKEN = /^[A-Za-z0-9_-]{22}$/;
const cardInclude = { sourceCity: true, destCity: true, owner: { include: { homeCity: true } } } satisfies Prisma.TripInclude;
type DeckTrip = Pick<Trip, 'destCityId' | 'dateFrom' | 'dateTo' | 'lookingFor' | 'includeNearby'>;

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

// Both trips have a ticket, on the same train number and the same day.
export const sameTrain = (mine: TrainOfTrip | null, other: TrainOfTrip) =>
  !!mine?.trainNumber && !!mine.trainDate && mine.trainNumber === other.trainNumber && mine.trainDate.getTime() === other.trainDate?.getTime();

type TripWithCities = Trip & { sourceCity: City; destCity: City };
type TrainOfTrip = Pick<Trip, 'trainNumber' | 'trainDate'>;
const NO_TRAIN = { trainNumber: null, trainName: null, trainDate: null, trainCoach: null };

@Injectable()
export class TripsService {
  // The cities with their coordinates, loaded once per process: the list is small (156 rows) and only a migration or the seed changes it,
  // and a deploy restarts the process. A failed load is not kept.
  private cities?: Promise<CityPoint[]>;

  // Ticket checks per person and India day. shortcut: per process, resets on deploy; move to a DB counter if the API runs more than one instance.
  private readonly ticketChecks = new Map<string, { day: string; count: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly realtime: RealtimeService,
    private readonly push: PushService,
    private readonly reviews: ReviewsService,
    // null: the ticket check is switched off (production without a key).
    @Inject(PnrClient) private readonly pnr: PnrClient | null,
  ) {}

  private readonly logger = new Logger(TripsService.name);

  async create(userId: string, dto: CreateTripDto) {
    const me = await this.requireCompleteProfile(userId);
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
          dateFlex: dto.dateFlex ?? DateFlex.FIXED,
          includeNearby: dto.includeNearby ?? true,
          mode: dto.mode,
          lookingFor: dto.lookingFor,
          note: dto.note?.trim() || null,
        },
        include: { sourceCity: true, destCity: true },
      });
    });
    // Not awaited: posting a trip never waits for the fan-out, and a failure here never fails the post.
    this.announceNewTrip(trip, me).catch((error) => this.logger.warn(`New-traveller fan-out failed: ${error instanceof Error ? error.message : 'unknown error'}`));
    return this.toTripView(trip);
  }

  // Tells the owners whose deck now shows `trip`: one in-app row per matching trip, and a push only for the first row a trip gets each IST day.
  // Run after the trip is committed. `now` is a parameter so tests can move the IST day.
  async announceNewTrip(trip: TripWithCities, poster: Pick<User, 'id' | 'name' | 'gender'>, now = new Date()) {
    // The deck rule of the new trip lists the trips whose deck shows the new trip: every part of the rule reads the same from both sides.
    // The deck never shows a group trip's owner a deck, so a group trip is no recipient. Verification is no part of the deck rule.
    const { where } = await this.deckRule(trip, poster);
    const recipients = await this.prisma.trip.findMany({
      where: { ...where, isGroup: false },
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: MAX_NEW_TRAVELLER_RECIPIENTS,
      select: { id: true, ownerId: true, owner: { select: { notifyNewTravellers: true } } },
    });
    if (recipients.length === 0) return;

    const pushable = await this.prisma.$transaction(async (tx) => {
      // shortcut: one global lock serialises fan-outs; switch to per-trip locks if trip posts reach several per second.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('new-travellers'))`;
      const today = await tx.notification.groupBy({
        by: ['tripId'],
        where: { type: 'NEW_TRAVELLER', tripId: { in: recipients.map((recipient) => recipient.id) }, createdAt: { gte: startOfTodayIST(now) } },
      });
      const hadOneToday = new Set(today.map((row) => row.tripId));
      await tx.notification.createMany({
        data: recipients.map((recipient) => ({ userId: recipient.ownerId, type: 'NEW_TRAVELLER' as const, tripId: recipient.id, targetTripId: trip.id, createdAt: now })),
      });
      return recipients.filter((recipient) => !hadOneToday.has(recipient.id) && recipient.owner.notifyNewTravellers);
    });

    this.realtime.emit([...new Set(recipients.map((recipient) => recipient.ownerId))], 'notification', { type: 'NEW_TRAVELLER' });
    // One push per person for this trip, to the deck of their earliest matching trip.
    const pushes = new Map<string, string>();
    for (const recipient of pushable) if (!pushes.has(recipient.ownerId)) pushes.set(recipient.ownerId, recipient.id);
    const body = `${firstName(poster.name)} is going ${shortDate(trip.dateFrom)} – ${shortDate(trip.dateTo)}`;
    const queue = [...pushes];
    for (let start = 0; start < queue.length; start += PUSH_BATCH_SIZE) {
      await Promise.all(
        queue.slice(start, start + PUSH_BATCH_SIZE).map(([ownerId, myTripId]) =>
          this.push
            .deliver([ownerId], { title: `New traveller to ${trip.destCity.name}`, body, url: `search?trip=${myTripId}`, tag: `new-traveller-${myTripId}` })
            .catch((error) => this.logger.warn(`Push failed: ${error instanceof Error ? error.message : 'unknown error'}`)),
        ),
      );
    }
  }

  trainCheck() {
    return { enabled: this.pnr !== null };
  }

  // Looks the PNR up once and keeps only train number, name, date and coach. The PNR is never stored, logged or put in an error.
  async setTrain(userId: string, tripId: string, dto: TrainTicketDto) {
    const trip = await this.requireOpenOwnTrip(userId, tripId);
    if (trip.mode !== 'TRAIN') throw new BadRequestException('Only train trips can have a ticket');
    if (!this.pnr) throw new ServiceUnavailableException('Ticket check is not available');
    this.useTicketCheck(userId);

    const ticket = await this.pnr.lookup(dto.pnr).catch((error) => {
      if (error instanceof PnrError && error.kind === 'NOT_FOUND') throw new BadRequestException('We could not find this PNR. Check the number.');
      if (error instanceof PnrError && error.kind === 'BUSY') throw new ServiceUnavailableException('Ticket check is busy. Try again later.');
      // Never the error itself: a client bug could name the PNR in its message.
      if (!(error instanceof PnrError)) this.logger.error('Ticket lookup failed unexpectedly');
      throw new ServiceUnavailableException('Ticket check is not available');
    });
    if (ticket.status === 'CANCELLED') throw new BadRequestException('This ticket is cancelled');
    if (ticket.journeyDate < isoDate(trip.dateFrom) || ticket.journeyDate > isoDate(trip.dateTo)) {
      throw new BadRequestException(`This ticket is for ${shortDate(toDate(ticket.journeyDate))}, outside this trip's dates`);
    }

    const updated = await this.prisma.trip.update({
      where: { id: tripId },
      data: { trainNumber: ticket.trainNumber, trainName: ticket.trainName, trainDate: toDate(ticket.journeyDate), trainCoach: ticket.status === 'CONFIRMED' ? ticket.coach : null },
      include: { sourceCity: true, destCity: true },
    });
    return this.toTripView(updated, await this.groupOf(updated));
  }

  // Any trip of mine, also a closed one: the ticket data is the person's own and may go at any time. A repeat changes nothing.
  async clearTrain(userId: string, tripId: string) {
    const trip = await this.prisma.trip.findFirst({ where: { id: tripId, ownerId: userId }, select: { id: true } });
    if (!trip) throw new NotFoundException('Trip not found');
    await this.prisma.trip.update({ where: { id: tripId }, data: NO_TRAIN });
  }

  // Counts before the provider call, with no await in between, so parallel requests cannot pass the limit.
  private useTicketCheck(userId: string) {
    const today = todayIST();
    const used = this.ticketChecks.get(userId);
    const count = used?.day === today ? used.count : 0;
    if (count >= MAX_TICKET_CHECKS_PER_DAY) throw new HttpException(`You can check up to ${MAX_TICKET_CHECKS_PER_DAY} tickets a day`, HttpStatus.TOO_MANY_REQUESTS);
    this.ticketChecks.set(userId, { day: today, count: count + 1 });
  }

  private async groupOf(trip: { id: string; isGroup: boolean }) {
    return trip.isGroup ? ((await groupCounts(this.prisma, [trip.id])).get(trip.id) ?? null) : null;
  }

  // The host turns an open trip of theirs into a group trip. Repeating it changes nothing; there is no way back.
  async makeGroup(userId: string, tripId: string) {
    const trip = await this.requireOpenOwnTrip(userId, tripId);
    const me = await this.requireCompleteProfile(userId);
    if (me.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before starting a group');
    if (trip.isGroup) return;
    await this.prisma.$transaction(async (tx) => {
      const converted = await tx.trip.updateMany({ where: { id: tripId, ownerId: userId, status: 'OPEN' }, data: { isGroup: true } });
      if (converted.count === 0) throw new BadRequestException('This trip is no longer open');
      await tx.tripMember.createMany({ data: [{ tripId, userId, status: 'MEMBER' }], skipDuplicates: true });
    });
  }

  // `tripId` is my own open trip (my deck); `dto.targetTripId` is the group I ask to join. The host decides later.
  async requestJoin(userId: string, tripId: string, dto: JoinRequestDto) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.requireDeckTrip(userId, tripId);
    if (me.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before asking to join');
    const { where: deckRule } = await this.deckRule(myTrip, me);

    const target = await this.prisma.$transaction(async (tx) => {
      // The lock makes "count, then create" atomic per person, so parallel requests cannot pass the daily limit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`joins:${userId}`}))`;
      // The host's own row, made when they start a group, is not a request.
      const today = await tx.tripMember.count({ where: { userId, createdAt: { gte: startOfTodayIST() }, trip: { ownerId: { not: userId } } } });
      if (today >= MAX_JOINS_PER_DAY) throw new HttpException('You have sent too many join requests today', HttpStatus.TOO_MANY_REQUESTS);

      // The deck rule again, so a hidden group, a solo trip and a group where I already have a row are all the same 404.
      const found = await tx.trip.findFirst({
        where: { id: dto.targetTripId, isGroup: true, ...deckRule },
        include: { destCity: true, owner: { select: { name: true } } },
      });
      if (!found) throw new NotFoundException('Trip not found');
      // Only a hint: approval counts again under the group lock.
      if ((await tx.tripMember.count({ where: { tripId: found.id, status: 'MEMBER' } })) >= MAX_GROUP_MEMBERS) throw new ConflictException('This group is full');

      const created = await tx.tripMember.createMany({
        data: [{ tripId: found.id, userId, status: 'PENDING', lookingFor: myTrip.lookingFor }],
        skipDuplicates: true,
      });
      if (created.count === 0) throw new NotFoundException('Trip not found');
      return found;
    });

    this.realtime.emit([target.ownerId, userId], 'group-updated', { tripId: target.id });
    this.push.notify([target.ownerId], {
      title: 'New join request',
      body: `${firstName(me.name)} wants to join your ${target.destCity.name} trip`,
      url: `groups/${target.id}`,
      tag: `group-${target.id}-requests`,
    });
    return { status: 'PENDING' as const };
  }

  async mine(userId: string) {
    const trips = await this.prisma.trip.findMany({
      where: { ownerId: userId },
      orderBy: { createdAt: 'desc' },
      take: MINE_LIMIT,
      include: { sourceCity: true, destCity: true, _count: { select: { shares: true } } },
    });
    const groupIds = trips.filter((trip) => trip.isGroup).map((trip) => trip.id);
    const counts = groupIds.length > 0 ? await groupCounts(this.prisma, groupIds) : new Map<string, TripGroup>();
    return trips.map((trip) => this.toTripView(trip, counts.get(trip.id) ?? null, trip._count.shares > 0));
  }

  // Closing a group trip ends the group: pending requests are declined and the members are told. The lock keeps an approval from landing in between.
  async close(userId: string, tripId: string) {
    const { changes, ended } = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`group:${tripId}`}))`;
      const closed = await tx.trip.updateManyAndReturn({ where: { id: tripId, ownerId: userId }, data: { status: 'CLOSED' }, select: { isGroup: true } });
      if (closed.length === 0) throw new NotFoundException('Trip not found');
      if (!closed[0].isGroup) return { changes: [], ended: [] };
      // The group has ended, so nobody shares live location in it any more.
      return { changes: [{ tripId, userId }, ...(await declinePending(tx, tripId))], ended: await endShares(tx, { audience: 'GROUP', tripId }) };
    });
    await announceEnded(this.prisma, this.realtime, ended);
    await announceGroupChanges(this.prisma, this.realtime, changes);
  }

  async deck(userId: string, tripId: string, query: DeckQueryDto) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.requireDeckTrip(userId, tripId);
    const { where: deckRule, kmTo } = await this.deckRule(myTrip, me);
    if (query.sameTrain && (!myTrip.trainNumber || !myTrip.trainDate)) throw new BadRequestException('Add your train ticket first');

    // Keyset paging on the deck order: swiped cards leave the deck, so page numbers would skip cards.
    // The cursor card's place is worked out again from its own trip and owner, so it works even after that card left the deck.
    const cursor = query.after
      ? await this.prisma.trip.findFirst({
          where: { id: query.after },
          select: { id: true, dateFrom: true, destCityId: true, owner: { select: { interests: true, travelStyle: true, sleepHabit: true, smoking: true, drinking: true } } },
        })
      : null;
    if (query.after && !cursor) throw new BadRequestException('Unknown trip');
    const rows = await this.prisma.trip.findMany({
      where: {
        ...deckRule,
        ...(query.sameTrain ? { trainNumber: myTrip.trainNumber, trainDate: myTrip.trainDate } : {}),
        // Only a PASS hides a group trip: a trip I liked before it became a group comes back, so I can ask to join.
        OR: [{ swipesReceived: { none: { tripId: myTrip.id } } }, { isGroup: true, swipesReceived: { none: { tripId: myTrip.id, action: 'PASS' } } }],
      },
      include: cardInclude,
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: RANK_LIMIT,
    });
    // The same destination first, then more in common, then the earlier trip: nobody is hidden, only moved down.
    const isNearby = (trip: { destCityId: number }) => trip.destCityId !== myTrip.destCityId;
    const ranked = rows.map((row) => ({ row, id: row.id, dateFrom: row.dateFrom, nearby: isNearby(row), inCommon: inCommon(me, row.owner) })).sort(deckOrder);
    const after = cursor && { id: cursor.id, dateFrom: cursor.dateFrom, nearby: isNearby(cursor), inCommon: inCommon(me, cursor.owner) };
    const rest = after ? ranked.filter((card) => deckOrder(card, after) > 0) : ranked;
    const page = rest.slice(0, PAGE_SIZE);
    // Opening the deck from the top means the owner has seen the new travellers of this trip. Paging on does not count.
    if (!query.after) {
      await this.prisma.notification.updateMany({ where: { userId, tripId: myTrip.id, type: 'NEW_TRAVELLER', read: false }, data: { read: true } });
    }
    const ratings = await this.reviews.ratingsFor(page.map((card) => card.row.ownerId));
    const groups = await this.groupCardsOf(page.map((card) => card.row));
    return {
      items: await Promise.all(page.map((card) => this.toCard(card.row, ratings.get(card.row.ownerId) ?? null, groups.get(card.id) ?? null, card.inCommon, kmTo(card.row.destCity), myTrip))),
      hasMore: rest.length > PAGE_SIZE,
    };
  }

  // Browse without a trip (BR-20d): the deck rule of a pretend trip to one destination, Any as the viewer's preference (so only the viewer's own gender is checked).
  // Nothing is hidden by swipes, and a like still goes through swipe() once the viewer has a trip of their own.
  async browse(userId: string, query: BrowseMemberQueryDto) {
    const me = await this.requireCompleteProfile(userId);
    const { where: deckRule } = await this.deckRule(this.browseTrip(query), me);
    const cursor = query.after ? await this.prisma.trip.findFirst({ where: { id: query.after }, select: { id: true, dateFrom: true } }) : null;
    if (query.after && !cursor) throw new BadRequestException('Unknown trip');
    const rows = await this.prisma.trip.findMany({
      where: { AND: [deckRule, cursor ? { OR: [{ dateFrom: { gt: cursor.dateFrom } }, { dateFrom: cursor.dateFrom, id: { gt: cursor.id } }] } : {}] },
      include: cardInclude,
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: PAGE_SIZE + 1,
    });
    const page = rows.slice(0, PAGE_SIZE);
    const ratings = await this.reviews.ratingsFor(page.map((row) => row.ownerId));
    const groups = await this.groupCardsOf(page);
    return {
      items: await Promise.all(page.map((row) => this.toCard(row, ratings.get(row.ownerId) ?? null, groups.get(row.id) ?? null, inCommon(me, row.owner), null, null))),
      hasMore: rows.length > PAGE_SIZE,
    };
  }

  // The logged-out list: Any trips only, solo trips only, and a limited card with no id, photo or bio. The first PAGE_SIZE, no paging.
  async browsePublic(query: BrowseQueryDto) {
    const { where: deckRule } = await this.deckRule(this.browseTrip(query), ANONYMOUS_VIEWER);
    const rows = await this.prisma.trip.findMany({
      where: { ...deckRule, isGroup: false },
      select: { dateFrom: true, dateTo: true, dateFlex: true, mode: true, destCity: { select: { name: true, state: true } }, owner: { select: { name: true, dob: true } } },
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      take: PAGE_SIZE + 1,
    });
    return {
      items: rows.slice(0, PAGE_SIZE).map((row) => ({
        destCity: row.destCity,
        dateFrom: isoDate(row.dateFrom),
        dateTo: isoDate(row.dateTo),
        dateFlex: row.dateFlex,
        mode: row.mode,
        owner: { firstName: firstName(row.owner.name), age: row.owner.dob ? ageOn(row.owner.dob) : null },
      })),
      hasMore: rows.length > PAGE_SIZE,
    };
  }

  // The owner, or the other person of an accepted match on this trip, makes a public link to the card (BR-20g). The same person always gets the same token.
  async share(userId: string, tripId: string) {
    const trip = await this.prisma.trip.findFirst({
      where: { id: tripId, OR: [{ ownerId: userId }, { requests: { some: { fromUserId: userId, status: 'ACCEPTED' } } }] },
      select: { status: true, dateTo: true },
    });
    if (!trip) throw new NotFoundException('Trip not found');
    if (trip.status !== 'OPEN' || isoDate(trip.dateTo) < todayIST()) throw new BadRequestException('This trip is no longer open');
    // Create, then read: two taps at once make one row, and both read the same token.
    await this.prisma.tripShare.createMany({ data: [{ token: randomBytes(16).toString('base64url'), tripId, sharedById: userId }], skipDuplicates: true });
    const { token } = await this.prisma.tripShare.findUniqueOrThrow({ where: { tripId_sharedById: { tripId, sharedById: userId } }, select: { token: true } });
    return { token };
  }

  // Only the owner. Removes every link of the trip, the match's too. Repeating it changes nothing.
  async stopSharing(userId: string, tripId: string) {
    const trip = await this.prisma.trip.findFirst({ where: { id: tripId, ownerId: userId }, select: { id: true } });
    if (!trip) throw new NotFoundException('Trip not found');
    await this.prisma.tripShare.deleteMany({ where: { tripId } });
  }

  // The logged-out view of a shared card: the deck card without ids and without the viewer-specific fields.
  async sharedPublic(token: string) {
    const { trip } = await this.findShare(token, null);
    const card = await this.toCard(trip, (await this.reviews.ratingsFor([trip.ownerId])).get(trip.ownerId) ?? null, (await this.groupCardsOf([trip])).get(trip.id) ?? null, 0, null, null);
    // Left out on purpose: the ids (a trip id would link this card to the deck) and the fields that only mean something to a logged-in viewer.
    const { id, inCommon: inCommonCount, distanceKm, sameTrain: train, owner: { id: ownerId, ...owner }, ...rest } = card;
    void [id, inCommonCount, distanceKm, train, ownerId];
    return { ...rest, owner };
  }

  // The logged-in view: the full deck card (the like needs its ids) and whether this member may like it.
  async sharedForMember(userId: string, token: string) {
    const me = await this.requireCompleteProfile(userId);
    const { trip } = await this.findShare(token, userId);
    const [ratings, groups] = [await this.reviews.ratingsFor([trip.ownerId]), await this.groupCardsOf([trip])];
    const item = await this.toCard(trip, ratings.get(trip.ownerId) ?? null, groups.get(trip.id) ?? null, inCommon(me, trip.owner), null, null);

    // The same pretend trip as browse, so this answer cannot drift from what a like would be allowed.
    const { where } = await this.deckRule(this.browseTrip({ destCityId: trip.destCityId }), me);
    const admitted = await this.prisma.trip.findFirst({ where: { id: trip.id, ...where }, select: { id: true } });
    const like = admitted ? 'OK' : trip.ownerId === me.id ? 'OWN_TRIP' : !lookingForAllows(trip.lookingFor, me.gender!) ? 'GENDER' : 'NOT_AVAILABLE';
    return { item, like } as const;
  }

  // One 404 for every reason: bad format, unknown token, closed or ended trip, owner banned or deleted, a block with the viewer, match over or banned.
  // `viewerId` null is a logged-out visitor, who has no block.
  private async findShare(token: string, viewerId: string | null) {
    const gone = () => new NotFoundException('This link no longer works');
    if (!SHARE_TOKEN.test(token)) throw gone();
    const share = await this.prisma.tripShare.findFirst({
      where: {
        token,
        sharedBy: { bannedAt: null, deletedAt: null },
        trip: { status: 'OPEN', dateTo: { gte: toDate(todayIST()) }, owner: ownerVisibleTo(viewerId ?? ANONYMOUS_VIEWER.id) },
      },
      include: { trip: { include: cardInclude } },
    });
    if (!share) throw gone();
    // A match's link lives only while the match does. A block or an unmatch cancels the request.
    if (share.sharedById !== share.trip.ownerId) {
      const match = await this.prisma.request.findFirst({ where: { tripId: share.trip.id, fromUserId: share.sharedById, status: 'ACCEPTED' }, select: { id: true } });
      if (!match) throw gone();
    }
    return share;
  }

  // The pretend trip of a browse: this destination, any gender, and the given dates (or from today for a year).
  private browseTrip({ destCityId, dateFrom, dateTo }: BrowseQueryDto): DeckTrip {
    if ((dateFrom === undefined) !== (dateTo === undefined)) throw new BadRequestException('Give both dates or neither');
    if (dateFrom !== undefined && dateTo! < dateFrom) throw new BadRequestException('dateTo must not be before dateFrom');
    const today = todayIST();
    return { destCityId, includeNearby: false, lookingFor: 'ANY', dateFrom: toDate(dateFrom ?? today), dateTo: toDate(dateTo ?? addDays(today, MAX_DAYS_AHEAD)) };
  }

  async swipe(userId: string, tripId: string, dto: SwipeDto) {
    const me = await this.requireCompleteProfile(userId);
    const myTrip = await this.requireDeckTrip(userId, tripId);
    const like = dto.action === 'LIKE';
    if (like && me.verificationStatus !== 'APPROVED') throw new ForbiddenException('Verify your ID before liking');
    const { where: deckRule } = await this.deckRule(myTrip, me);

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
        where: { id: dto.targetTripId, ...deckRule },
        include: { owner: { select: { verificationStatus: true, phone: true } } },
      });
      if (!target) throw new NotFoundException('Trip not found');
      // Old app versions show a group trip as a normal card. A like would make a 1:1 match with the host, so it is refused; the new app asks to join instead.
      if (like && target.isGroup) throw new ConflictException('This is a group trip. Update Saathi to ask to join.');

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
    const { where: deckRule, kmTo } = await this.deckRule(myTrip, me);

    const last = await this.prisma.swipe.findFirst({ where: { tripId, action: 'PASS' }, orderBy: { createdAt: 'desc' }, select: { targetTripId: true } });
    // A parallel undo may have taken it already: the delete count says who won.
    const removed = last && (await this.prisma.swipe.deleteMany({ where: { tripId, targetTripId: last.targetTripId, action: 'PASS' } }));
    if (!last || removed?.count === 0) throw new ConflictException('Nothing to undo');

    // The card comes back only if it is still in the deck (it may have been closed or blocked since).
    const card = await this.prisma.trip.findFirst({
      where: { id: last.targetTripId, ...deckRule },
      include: cardInclude,
    });
    const ratings = card ? await this.reviews.ratingsFor([card.ownerId]) : null;
    const groups = card ? await this.groupCardsOf([card]) : null;
    return { item: card && (await this.toCard(card, ratings?.get(card.ownerId) ?? null, groups?.get(card.id) ?? null, inCommon(me, card.owner), kmTo(card.destCity), myTrip)) };
  }

  private cityPoints() {
    this.cities ??= this.prisma.city.findMany({ select: { id: true, lat: true, lng: true } }).catch((error) => {
      this.cities = undefined;
      throw error;
    });
    return this.cities;
  }

  // The deck rule of `myTrip` (the one function the deck, every swipe and every join check use), and how far a card's destination is from mine.
  // requireCompleteProfile has checked the gender, which is why deckWhere may take it as set.
  private async deckRule(myTrip: DeckTrip, me: Pick<User, 'id' | 'gender'>) {
    const cities = await this.cityPoints();
    const mine = cities.find((city) => city.id === myTrip.destCityId);
    return {
      where: deckWhere(myTrip, me as { id: string; gender: Gender }, nearbyCityIds(cities, myTrip.destCityId)),
      // Whole km from my destination; null for the same city.
      kmTo: (city: CityPoint) => {
        const km = mine && mine.id !== city.id ? distanceKm(mine, city) : null;
        return km === null ? null : Math.round(km);
      },
    };
  }

  private async requireOpenOwnTrip(userId: string, tripId: string) {
    const trip = await this.prisma.trip.findFirst({ where: { id: tripId, ownerId: userId } });
    if (!trip) throw new NotFoundException('Trip not found');
    if (trip.status !== 'OPEN' || isoDate(trip.dateTo) < todayIST()) throw new BadRequestException('This trip is no longer open');
    return trip;
  }

  // A group trip has no deck of its own: its host only gets requests.
  private async requireDeckTrip(userId: string, tripId: string) {
    const trip = await this.requireOpenOwnTrip(userId, tripId);
    if (trip.isGroup) throw new ConflictException('Group trips grow by join requests');
    return trip;
  }

  // One query for all group trips of a page; none when the page has no group trip.
  private async groupCardsOf(trips: { id: string; isGroup: boolean }[]) {
    const ids = trips.filter((trip) => trip.isGroup).map((trip) => trip.id);
    return ids.length > 0 ? groupCards(this.prisma, ids) : new Map<string, GroupCard>();
  }

  // Never add phone or any swipe information here: numbers are shared only per match.
  // `myTrain` is the viewer's own trip's train; browse has no trip, so it passes null and no card there is marked.
  private async toCard(
    trip: Prisma.TripGetPayload<{ include: typeof cardInclude }>,
    rating: Rating | null,
    group: GroupCard | null,
    inCommonCount: number,
    distanceKm: number | null,
    myTrain: TrainOfTrip | null,
  ) {
    return {
      id: trip.id,
      sourceCity: cityView(trip.sourceCity),
      destCity: cityView(trip.destCity),
      dateFrom: isoDate(trip.dateFrom),
      dateTo: isoDate(trip.dateTo),
      dateFlex: trip.dateFlex,
      includeNearby: trip.includeNearby,
      mode: trip.mode,
      lookingFor: trip.lookingFor,
      note: trip.note,
      group,
      // Viewer-specific, so it sits next to the owner card, which the host also gets for join requests.
      inCommon: inCommonCount,
      // Whole km from the viewer's destination to this one; null for the same city.
      distanceKm,
      // The train number and name only when it is the viewer's own train on the same day. Never the coach.
      sameTrain: sameTrain(myTrain, trip) ? { number: trip.trainNumber, name: trip.trainName } : null,
      owner: await ownerCard(this.storage, trip.owner, rating),
    };
  }

  private async requireCompleteProfile(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new UnauthorizedException();
    if (!isProfileComplete(user)) throw new ForbiddenException('Complete your profile first');
    return user;
  }

  private validateDates({ dateFrom, dateTo, dateFlex = DateFlex.FIXED }: CreateTripDto) {
    const today = todayIST();
    const maxSpan = dateFlex === DateFlex.FIXED ? MAX_SPAN_DAYS : MAX_FLEX_SPAN_DAYS;
    if (dateFrom < today) throw new BadRequestException('dateFrom cannot be in the past');
    if (dateTo < dateFrom) throw new BadRequestException('dateTo must not be before dateFrom');
    if (daysBetween(dateFrom, dateTo) > maxSpan) throw new BadRequestException(`A trip can span at most ${maxSpan} days`);
    if (dateFrom > addDays(today, MAX_DAYS_AHEAD)) throw new BadRequestException(`dateFrom can be at most ${MAX_DAYS_AHEAD} days ahead`);
    if (dateFlex === DateFlex.WEEKENDS && !hasWeekend(dateFrom, dateTo)) throw new BadRequestException('Pick a range with a weekend in it');
  }

  private toTripView(trip: TripWithCities, group: TripGroup | null = null, sharing = false) {
    return {
      id: trip.id,
      sourceCity: cityView(trip.sourceCity),
      destCity: cityView(trip.destCity),
      dateFrom: isoDate(trip.dateFrom),
      dateTo: isoDate(trip.dateTo),
      dateFlex: trip.dateFlex,
      includeNearby: trip.includeNearby,
      mode: trip.mode,
      lookingFor: trip.lookingFor,
      note: trip.note,
      status: trip.status,
      group,
      // At least one share link exists (BR-20g).
      sharing,
      // Only the owner gets this view; other people see at most the train number on a card (sameTrain), never the coach.
      train: trip.trainNumber && trip.trainName && trip.trainDate ? { number: trip.trainNumber, name: trip.trainName, date: isoDate(trip.trainDate), coach: trip.trainCoach } : null,
      createdAt: trip.createdAt.toISOString(),
    };
  }
}
