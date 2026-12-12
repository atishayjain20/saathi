import { Body, Controller, Post } from '@nestjs/common';
import { CurrentUserId } from '../auth/current-user.decorator';
import { CreateReportDto } from './dto';
import { ReportsService } from './reports.service';

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Post()
  create(@CurrentUserId() reporterId: string, @Body() dto: CreateReportDto) {
    return this.reports.create(reporterId, dto);
  }
}
