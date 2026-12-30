import { Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { ReportsModule } from '../reports/reports.module';
import { RequestsModule } from '../requests/requests.module';
import { StorageModule } from '../storage/storage.module';
import { GroupAlbumController, RequestAlbumController } from './album.controller';
import { AlbumService } from './album.service';
import { GroupKharchaController, RequestKharchaController } from './kharcha.controller';
import { KharchaService } from './kharcha.service';
import { GroupPlanController, RequestPlanController } from './plan.controller';
import { PlanService } from './plan.service';

// Realtime is a global module. The plan reuses the chat and group access checks, so it imports both modules and nothing imports it. The album also stores files and files reports.
@Module({ imports: [RequestsModule, GroupsModule, StorageModule, ReportsModule],
  controllers: [RequestPlanController, GroupPlanController, RequestKharchaController, GroupKharchaController, RequestAlbumController, GroupAlbumController],
  providers: [PlanService, KharchaService, AlbumService],
 })
export class PlanModule {}
