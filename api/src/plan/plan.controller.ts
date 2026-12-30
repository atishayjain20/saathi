import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreatePlanItemDto, UpdatePlanItemDto } from './dto';
import { PlanService } from './plan.service';

@Controller('requests/:requestId/plan')
export class RequestPlanController {
  constructor(private readonly plan: PlanService) {}

  @Get()
  list(@CurrentUserId() userId: string, @Param('requestId') requestId: string) {
    return this.plan.list(userId, { requestId });
  }

  @Post()
  create(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Body() dto: CreatePlanItemDto) {
    return this.plan.create(userId, { requestId }, dto);
  }

  @Patch(':itemId')
  update(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('itemId') itemId: string, @Body() dto: UpdatePlanItemDto) {
    return this.plan.update(userId, { requestId }, itemId, dto);
  }

  @Delete(':itemId')
  @HttpCode(204)
  remove(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('itemId') itemId: string) {
    return this.plan.remove(userId, { requestId }, itemId);
  }
}

@Controller('groups/:tripId/plan')
export class GroupPlanController {
  constructor(private readonly plan: PlanService) {}

  @Get()
  list(@CurrentUserId() userId: string, @Param('tripId') tripId: string) {
    return this.plan.list(userId, { tripId });
  }

  @Post()
  create(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: CreatePlanItemDto) {
    return this.plan.create(userId, { tripId }, dto);
  }

  @Patch(':itemId')
  update(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('itemId') itemId: string, @Body() dto: UpdatePlanItemDto) {
    return this.plan.update(userId, { tripId }, itemId, dto);
  }

  @Delete(':itemId')
  @HttpCode(204)
  remove(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('itemId') itemId: string) {
    return this.plan.remove(userId, { tripId }, itemId);
  }
}
