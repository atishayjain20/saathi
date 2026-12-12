import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateTripDto, SearchTripsDto } from './dto';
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

  @Get('search')
  search(@CurrentUserId() userId: string, @Query() query: SearchTripsDto) {
    return this.trips.search(userId, query);
  }

  @Post(':id/close')
  @HttpCode(204)
  close(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.trips.close(userId, id);
  }
}
