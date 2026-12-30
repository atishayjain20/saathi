import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { ChatGateway } from './chat.gateway';
import { DemoReplyService } from './demo-reply.service';
import { NotificationsService } from './notifications.service';
import { RequestsController } from './requests.controller';
import { RequestsService } from './requests.service';

@Module({
  // AuthModule for JwtService (the gateway checks tokens), UsersModule for the shared active-user check.
  imports: [AuthModule, UsersModule, StorageModule, ReviewsModule],
  controllers: [RequestsController],
  providers: [RequestsService, DemoReplyService, NotificationsService, ChatGateway],
  exports: [RequestsService],
})
export class RequestsModule {}
