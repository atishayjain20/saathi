import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUserId } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import { BrowseMemberQueryDto, BrowseQueryDto, CreateTripDto, DeckQueryDto, JoinRequestDto, SwipeDto, TrainTicketDto } from './dto';
import { TripsService } from './trips.service';

@Controller('trips')
export class TripsController {
  constructor(private readonly trips: TripsService) {}

  @Post()
  create(@CurrentUserId() userId: string, @Body() dto: CreateTripDto) {
    return this.trips.create(userId, dto);
  }

  @Get('mine')
  mine(@CurrentUserId() userId: string) {
    return this.trips.mine(userId);
  }

  // Declared before the `:id` routes. The app asks it before it shows "Add train ticket".
  @Get('train-check')
  trainCheck() {
    return this.trips.trainCheck();
  }

  // Browse is declared before the `:id` routes. A member sees full cards of one destination, without a trip of their own (BR-20d).
  @Get('browse')
  browse(@CurrentUserId() userId: string, @Query() query: BrowseMemberQueryDto) {
    return this.trips.browse(userId, query);
  }

  // Logged-out visitors get limited cards. Public, so it has its own per-IP limit and a short cache.
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'public, max-age=60')
  @Get('browse/public')
  browsePublic(@Query() query: BrowseQueryDto) {
    return this.trips.browsePublic(query);
  }

  // A shared card (BR-20g) for people with no login. Never cached, never indexed, and one 404 for every reason. The token is in the path on purpose: the link is meant to be posted publicly.
  @Public()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Get('shared/:token')
  sharedPublic(@Param('token') token: string) {
    return this.trips.sharedPublic(token);
  }

  // The same card for a logged-in member, with the ids a like needs and whether this member may like it.
  @Get('shared/:token/member')
  sharedMember(@CurrentUserId() userId: string, @Param('token') token: string) {
    return this.trips.sharedForMember(userId, token);
  }

  @Get(':id/deck')
  deck(@CurrentUserId() userId: string, @Param('id') id: string, @Query() query: DeckQueryDto) {
    return this.trips.deck(userId, id, query);
  }

  @Post(':id/swipes')
  swipe(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: SwipeDto) {
    return this.trips.swipe(userId, id, dto);
  }

  @Post(':id/swipes/undo')
  @HttpCode(200)
  undo(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.undoPass(userId, id);
  }

  @Post(':id/group')
  @HttpCode(204)
  makeGroup(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.makeGroup(userId, id);
  }

  // `id` is my own trip (the deck); the body names the group trip I ask to join.
  @Post(':id/join-requests')
  requestJoin(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: JoinRequestDto) {
    return this.trips.requestJoin(userId, id, dto);
  }

  // The PNR travels in the body, never in the URL, so access logs never see it. 10 checks per 10 minutes per IP; the service adds 5 a day per person.
  @Put(':id/train')
  @Throttle({ default: { limit: 10, ttl: 10 * 60_000 } })
  setTrain(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: TrainTicketDto) {
    return this.trips.setTrain(userId, id, dto);
  }

  @Delete(':id/train')
  @HttpCode(204)
  clearTrain(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.clearTrain(userId, id);
  }

  @Post(':id/close')
  @HttpCode(204)
  close(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.close(userId, id);
  }

  @Post(':id/share')
  @HttpCode(200)
  share(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.share(userId, id);
  }

  @Delete(':id/share')
  @HttpCode(204)
  stopSharing(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.stopSharing(userId, id);
  }
}
