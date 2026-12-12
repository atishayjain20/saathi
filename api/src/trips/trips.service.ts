import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { City, Gender, Trip } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ageOn } from '../users/age';
import { isProfileComplete } from '../users/user-view';
import { addDays, daysBetween, toDate, todayIST } from './dates';
import { CreateTripDto, SearchTripsDto } from './dto';
import { gendersAllowedBy, lookingForsAllowing } from './matching';

const MAX_OPEN_TRIPS = 10;
const MAX_SPAN_DAYS = 30;
const MAX_DAYS_AHEAD = 365;
const PAGE_SIZE = 20;
const MINE_LIMIT = 100;

const cityView = (city: City) => ({ id: city.id, name: city.name, state: city.state });
const isoDate = (date: Date) => date.toISOString().slice(0, 10);

type TripWithCities = Trip & { sourceCity: City; destCity: City };

@Injectable()
export class TripsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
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

  async search(userId: string, query: SearchTripsDto) {
    const searcher = await this.requireCompleteProfile(userId);
    if (query.dateTo < query.dateFrom) throw new BadRequestException('dateTo must not be before dateFrom');

    const today = todayIST();
    const rows = await this.prisma.trip.findMany({
      where: {
        sourceCityId: query.sourceCityId,
        destCityId: query.destCityId,
        status: 'OPEN',
        ownerId: { not: userId },
        // Overlap with the searched dates, and the trip has not ended yet.
        dateFrom: { lte: toDate(query.dateTo) },
        dateTo: { gte: toDate(query.dateFrom > today ? query.dateFrom : today) },
        // The trip accepts the searcher's gender ...
        lookingFor: { in: lookingForsAllowing(searcher.gender as Gender) },
        // ... and the searcher's preference accepts the owner's gender.
        // shortcut: the block filter (step 6) goes in this where clause; account deletion (step 6) adds a deletedAt check too.
        owner: { bannedAt: null, gender: { in: gendersAllowedBy(query.lookingFor) } },
      },
      include: { sourceCity: true, destCity: true, owner: { include: { homeCity: true } } },
      orderBy: [{ dateFrom: 'asc' }, { id: 'asc' }],
      skip: (query.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE + 1,
    });

    const items = await Promise.all(
      rows.slice(0, PAGE_SIZE).map(async (trip) => ({
        id: trip.id,
        sourceCity: cityView(trip.sourceCity),
        destCity: cityView(trip.destCity),
        dateFrom: isoDate(trip.dateFrom),
        dateTo: isoDate(trip.dateTo),
        mode: trip.mode,
        lookingFor: trip.lookingFor,
        note: trip.note,
        // Never add phone here: numbers are shared only per connection (step 5).
        owner: {
          id: trip.owner.id,
          name: trip.owner.name,
          age: trip.owner.dob ? ageOn(trip.owner.dob) : null,
          gender: trip.owner.gender,
          homeCity: trip.owner.homeCity && cityView(trip.owner.homeCity),
          languages: trip.owner.languages,
          photoUrl: await this.storage.createViewUrl(trip.owner.photoKey, trip.owner.photoEtag),
          verified: trip.owner.verificationStatus === 'APPROVED',
        },
      })),
    );
    return { items, page: query.page, hasMore: rows.length > PAGE_SIZE };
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
