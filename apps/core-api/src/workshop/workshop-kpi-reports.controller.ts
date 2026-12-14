import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  WorkshopKpiReportQueryDto,
  WorkshopKpiReportResponseDto,
} from './dto/workshop-kpi-reports.dto.js';
import { WorkshopKpiReportsService } from './workshop-kpi-reports.service.js';

@ApiTags('Workshop reports')
@UseGuards(PermissionGuard)
@Controller('reports')
export class WorkshopKpiReportsController {
  constructor(private readonly reports: WorkshopKpiReportsService) {}

  @Get('workshop-kpis')
  @ApiOperation({ summary: 'Read workshop KPIs for a site and date range' })
  @ApiOkResponse({ type: WorkshopKpiReportResponseDto })
  getWorkshopKpis(
    @Query() query: WorkshopKpiReportQueryDto,
  ): Promise<WorkshopKpiReportResponseDto> {
    return this.reports.getReport(query, { mechanicDetail: false });
  }

  @Get('workshop-kpis/mechanics')
  @ApiOperation({
    summary: 'Read workshop KPIs including per-employee rows',
  })
  @ApiOkResponse({ type: WorkshopKpiReportResponseDto })
  getWorkshopKpisByMechanic(
    @Query() query: WorkshopKpiReportQueryDto,
  ): Promise<WorkshopKpiReportResponseDto> {
    return this.reports.getReport(query, { mechanicDetail: true });
  }
}
