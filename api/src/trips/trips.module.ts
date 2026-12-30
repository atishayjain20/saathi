import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ReviewsModule } from '../reviews/reviews.module';
import { StorageModule } from '../storage/storage.module';
import { createPnrClient } from './pnr/create-pnr-client';
import { PnrClient } from './pnr/pnr-client';
import { TripsController } from './trips.controller';
import { TripsService } from './trips.service';

@Module({
  imports: [StorageModule, ReviewsModule],
  controllers: [TripsController],
  providers: [
    TripsService,
    // null means the ticket check is off (see createPnrClient).
    {
      provide: PnrClient,
      inject: [ConfigService],
      useFactory: (config: ConfigService) =>
        createPnrClient({ NODE_ENV: config.get('NODE_ENV'), RAILRADAR_API_KEY: config.get('RAILRADAR_API_KEY'), RENDER: config.get('RENDER') }),
    },
  ],
})
export class TripsModule {}
