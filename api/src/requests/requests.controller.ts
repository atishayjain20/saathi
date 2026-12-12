import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateRequestDto, ListRequestsQueryDto, MessagesQueryDto, SendMessageDto, SharePhoneDto } from './dto';
import { NotificationsService } from './notifications.service';
import { RequestsService } from './requests.service';

@Controller()
export class RequestsController {
  constructor(
    private readonly requests: RequestsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Post('trips/:id/requests')
  create(@CurrentUserId() userId: string, @Param('id') tripId: string, @Body() dto: CreateRequestDto) {
    return this.requests.create(userId, tripId, dto);
  }

  @Get('requests')
  list(@CurrentUserId() userId: string, @Query() { box }: ListRequestsQueryDto) {
    return this.requests.list(userId, box);
  }

  @Get('requests/:id')
  get(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.requests.get(userId, id);
  }

  @Post('requests/:id/accept')
  @HttpCode(204)
  accept(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.requests.accept(userId, id);
  }

  @Post('requests/:id/decline')
  @HttpCode(204)
  decline(@CurrentUserId() userId: string, @Param('id') id: string) {
    return this.requests.decline(userId, id);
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
