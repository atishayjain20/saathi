import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateTripDto, DeckQueryDto, SwipeDto } from './dto';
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

  @Post(':id/close')
  @HttpCode(204)
  close(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.close(userId, id);
  }
}
