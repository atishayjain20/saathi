import { Body, CanActivate, Controller, Get, Header, Headers, HttpCode, Injectable, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { CurrentUserId } from '../auth/current-user.decorator';
import { Public } from '../auth/public.decorator';
import { PointDto, StartShareDto, ViewSharesQueryDto } from './dto';
import { LocationService } from './location.service';

const isEnabled = (config: ConfigService) => config.get<string>('LIVE_LOCATION_ENABLED') === 'true';

// While LIVE_LOCATION_ENABLED is not "true", every route below answers 404 as if it did not exist.
@Injectable()
export class LocationEnabledGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate() {
    if (!isEnabled(this.config)) throw new NotFoundException();
    return true;
  }
}

// The one route that answers while the feature is off: the app asks it before it shows any entry point.
@Controller('location-shares/config')
export class LocationConfigController {
  constructor(private readonly config: ConfigService) {}

  @Get()
  get() {
    return { enabled: isEnabled(this.config) };
  }
}

// The device and the family page have no login, so their routes are @Public and carry a secret in a header (never in the path, which access logs record).
const THROTTLE = { default: { limit: 30, ttl: 60_000 } };

@UseGuards(LocationEnabledGuard)
@Controller('location-shares')
export class LocationController {
  constructor(private readonly location: LocationService) {}

  @Post()
  start(@CurrentUserId() userId: string, @Body() dto: StartShareDto) {
    return this.location.start(userId, dto);
  }

  @Get('mine')
  mine(@CurrentUserId() userId: string) {
    return this.location.mine(userId);
  }

  // The family page: no login, first name and point only. Never cached, never indexed, and a 404 looks the same for every reason.
  @Public()
  @Throttle(THROTTLE)
  @Header('Cache-Control', 'no-store')
  @Header('X-Robots-Tag', 'noindex, nofollow')
  @Get('link')
  link(@Headers('x-link-token') token?: string) {
    return this.location.viewByLink(token);
  }

  @Get()
  list(@CurrentUserId() userId: string, @Query() query: ViewSharesQueryDto) {
    return this.location.listFor(userId, query);
  }

  @Post(':id/stop')
  @HttpCode(204)
  async stop(@CurrentUserId() userId: string, @Param('id') id: string) {
    await this.location.stop(userId, id);
  }

  @Public()
  @Throttle(THROTTLE)
  @Post(':id/points')
  @HttpCode(204)
  async point(@Param('id') id: string, @Headers('x-share-key') key: string | undefined, @Body() dto: PointDto) {
    await this.location.point(id, key, dto);
  }

  @Public()
  @Throttle(THROTTLE)
  @Post(':id/end')
  @HttpCode(204)
  async end(@Param('id') id: string, @Headers('x-share-key') key: string | undefined) {
    await this.location.end(id, key);
  }
}
