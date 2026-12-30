import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateExpenseDto, CreateSettlementDto, UpdateExpenseDto } from './kharcha.dto';
import { KharchaService } from './kharcha.service';

@Controller('requests/:requestId/kharcha')
export class RequestKharchaController {
  constructor(private readonly kharcha: KharchaService) {}

  @Get()
  get(@CurrentUserId() userId: string, @Param('requestId') requestId: string) {
    return this.kharcha.get(userId, { requestId });
  }

  @Post('expenses')
  createExpense(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Body() dto: CreateExpenseDto) {
    return this.kharcha.createExpense(userId, { requestId }, dto);
  }

  @Patch('expenses/:expenseId')
  updateExpense(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('expenseId') expenseId: string, @Body() dto: UpdateExpenseDto) {
    return this.kharcha.updateExpense(userId, { requestId }, expenseId, dto);
  }

  @Delete('expenses/:expenseId')
  @HttpCode(204)
  deleteExpense(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('expenseId') expenseId: string) {
    return this.kharcha.deleteExpense(userId, { requestId }, expenseId);
  }

  @Post('settlements')
  markPaid(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Body() dto: CreateSettlementDto) {
    return this.kharcha.markPaid(userId, { requestId }, dto);
  }

  @Delete('settlements/:settlementId')
  @HttpCode(204)
  undoPaid(@CurrentUserId() userId: string, @Param('requestId') requestId: string, @Param('settlementId') settlementId: string) {
    return this.kharcha.undoPaid(userId, { requestId }, settlementId);
  }
}

@Controller('groups/:tripId/kharcha')
export class GroupKharchaController {
  constructor(private readonly kharcha: KharchaService) {}

  @Get()
  get(@CurrentUserId() userId: string, @Param('tripId') tripId: string) {
    return this.kharcha.get(userId, { tripId });
  }

  @Post('expenses')
  createExpense(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: CreateExpenseDto) {
    return this.kharcha.createExpense(userId, { tripId }, dto);
  }

  @Patch('expenses/:expenseId')
  updateExpense(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('expenseId') expenseId: string, @Body() dto: UpdateExpenseDto) {
    return this.kharcha.updateExpense(userId, { tripId }, expenseId, dto);
  }

  @Delete('expenses/:expenseId')
  @HttpCode(204)
  deleteExpense(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('expenseId') expenseId: string) {
    return this.kharcha.deleteExpense(userId, { tripId }, expenseId);
  }

  @Post('settlements')
  markPaid(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Body() dto: CreateSettlementDto) {
    return this.kharcha.markPaid(userId, { tripId }, dto);
  }

  @Delete('settlements/:settlementId')
  @HttpCode(204)
  undoPaid(@CurrentUserId() userId: string, @Param('tripId') tripId: string, @Param('settlementId') settlementId: string) {
    return this.kharcha.undoPaid(userId, { tripId }, settlementId);
  }
}
