import { Module } from '@nestjs/common';
import { ReviewsModule } from '../reviews/reviews.module';
import { StorageModule } from '../storage/storage.module';
import { GroupsController } from './groups.controller';
import { GroupsService } from './groups.service';

// Realtime and push are global modules.
@Module({ imports: [StorageModule, ReviewsModule], controllers: [GroupsController], providers: [GroupsService], exports: [GroupsService] })
export class GroupsModule {}
