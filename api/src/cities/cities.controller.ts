import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Public } from '../auth/public.decorator';
import { PrismaService } from '../prisma/prisma.service';

class CitiesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  q?: string;
}

@Public()
@Controller('cities')
export class CitiesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  search(@Query() { q }: CitiesQueryDto) {
    return this.prisma.city.findMany({
      where: q ? { name: { startsWith: q, mode: 'insensitive' } } : undefined,
      orderBy: { name: 'asc' },
      take: 20,
      select: { id: true, name: true, state: true },
    });
  }
}
