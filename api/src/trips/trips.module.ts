import { Module } from '@nestjs/common';
import { ReviewsModule } from '../reviews/reviews.module';
import { StorageModule } from '../storage/storage.module';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

@Module({ imports: [StorageModule, ReviewsModule], controllers: [TripsController], providers: [TripsService] })
export class TripsModule {}
