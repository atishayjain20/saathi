import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { MessagesQueryDto, SendMessageDto } from '../requests/dto';
import { GroupsService } from './groups.service';

// A group is identified by its trip id. Everything here answers 404 to anyone who is not in the group.
@Controller('groups')
export class GroupsController {
  constructor(private readonly groups: GroupsService) {}

  @Get()
  list(@CurrentUserId() userId: string) {
    return this.groups.list(userId);
  }

  @Get(':tripId')
  get(@CurrentUserId() userId: string, @Param('tripId') tripId: string) {
    return this.groups.get(userId, tripId);
  }

  @Get(':tripId/messages')
  listMessages(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Query() query: MessagesQueryDto) {
    return this.groups.listMessages(userId, tripId, query);
  }

  @Post(':tripId/messages')
  sendMessage(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: SendMessageDto) {
    return this.groups.sendMessage(userId, tripId, dto.body);
  }

  @Post(':tripId/requests/:userId/approve')
  @HttpCode(204)
  approve(@CurrentUserId() hostId: string, @Param('tripId') tripId: string, @Param('userId') userId: string) {
    return this.groups.approve(hostId, tripId, userId);
  }

  @Post(':tripId/requests/:userId/decline')
  @HttpCode(204)
  decline(@CurrentUserId() hostId: string, @Param('tripId') tripId: string, @Param('userId') userId: string) {
    return this.groups.decline(hostId, tripId, userId);
  }

  @Post(':tripId/leave')
  @HttpCode(204)
  leave(@CurrentUserId() userId: string, @Param('tripId') tripId: string) {
    return this.groups.leave(userId, tripId);
  }

  @Post(':tripId/members/:userId/remove')
  @HttpCode(204)
  remove(@CurrentUserId() hostId: string, @Param('tripId') tripId: string, @Param('userId') userId: string) {
    return this.groups.remove(hostId, tripId, userId);
  }
}
