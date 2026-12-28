import { Body, Controller, Param, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateReviewDto } from './dto';
import { ReviewsService } from './reviews.service';

@Controller()
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Post('requests/:id/review')
  create(@CurrentUserId() userId: string, @Param('id') id: string, @Body() dto: CreateReviewDto) {
    return this.reviews.create(userId, id, dto);
  }
}
