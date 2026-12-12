import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { MessagesQueryDto, SendMessageDto, SharePhoneDto } from './dto';
import { NotificationsService } from './notifications.service';
import { RequestsService } from './requests.service';

@Controller()
export class RequestsController {
  constructor(
    private readonly requests: RequestsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Get('requests')
  list(@CurrentUserId() userId: string) {
    return this.requests.list(userId);
  }

  @Get('requests/:id')
  get(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.requests.get(userId, id);
  }

  @Post('requests/:id/cancel')
  @HttpCode(204)
  cancel(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.requests.cancel(userId, id);
  }

  @Get('requests/:id/messages')
  listMessages(@CurrentUserId() userId: string, @Param('id') id: string, @Query() query: MessagesQueryDto) {
    return this.requests.listMessages(userId, id, query);
  }

  @Post('requests/:id/messages')
  sendMessage(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: SendMessageDto) {
    return this.requests.sendMessage(userId, id, dto.body);
  }

  @Post('requests/:id/share-phone')
  @HttpCode(204)
  sharePhone(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: SharePhoneDto) {
    return this.requests.sharePhone(userId, id, dto.share);
  }

  @Get('notifications')
  listNotifications(@CurrentUserId() userId: string) {
    return this.notifications.list(userId);
  }

  @Post('notifications/read-all')
  @HttpCode(204)
  readAllNotifications(@CurrentUserId() userId: string) {
    return this.notifications.readAll(userId);
  }
}
