import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { BlocksService } from './blocks.service';
import { BlockUserDto } from './dto';

@Controller('blocks')
export class BlocksController {
  constructor(private readonly blocks: BlocksService) {}

  @Post()
  @HttpCode(204)
  block(@CurrentUserId() userId: string, @Body() dto: BlockUserDto) {
    return this.blocks.block(userId, dto.userId);
  }

  @Delete(':userId')
  @HttpCode(204)
  unblock(@CurrentUserId() userId: string, @Param('userId') blockedId: string) {
    return this.blocks.unblock(userId, blockedId);
  }

  @Get()
  list(@CurrentUserId() userId: string) {
    return this.blocks.list(userId);
  }
}
