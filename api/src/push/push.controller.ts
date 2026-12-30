import { Body, Controller, Delete, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUserId } from '../auth/current-user.decorator';
import { RegisterPushDto, UnregisterPushDto } from './dto';
import { PushService } from './push.service';

const TEN_MINUTES = 10 * 60 * 1000;

@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  @Get('config')
  config() {
    return this.push.config();
  }

  @Throttle({ default: { limit: 5, ttl: TEN_MINUTES } })
  @Post('test')
  @HttpCode(200)
  test(@CurrentUserId() userId: string) {
    return this.push.test(userId);
  }

  @Post('subscriptions')
  @HttpCode(204)
  register(@CurrentUserId() userId: string, @Body() dto: RegisterPushDto) {
    return this.push.register(userId, dto);
  }

  @Delete('subscriptions')
  @HttpCode(204)
  remove(@CurrentUserId() userId: string, @Body() dto: UnregisterPushDto) {
    return this.push.remove(userId, dto.endpoint);
  }
}
