import { Module } from '@nestjs/common';
import { GroupsModule } from '../groups/groups.module';
import { RequestsModule } from '../requests/requests.module';
import { GroupPlanController, RequestPlanController } from './plan.controller';
import { PlanService } from './plan.service';

// Realtime is a global module. The plan reuses the chat and group access checks, so it imports both modules and nothing imports it.
@Module({ imports: [RequestsModule, GroupsModule], controllers: [RequestPlanController, GroupPlanController], providers: [PlanService] })
export class PlanModule {}
