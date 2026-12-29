import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  UpdateWorkshopKpiPersonReportDto,
  WorkshopKpiPersonReportResponseDto,
} from './dto/workshop-kpi-person-report.dto.js';
import { WorkshopKpiPersonReportService } from './workshop-kpi-person-report.service.js';

@ApiTags('Workshop reports')
@UseGuards(PermissionGuard)
@Controller('reports')
export class WorkshopKpiPersonReportController {
  constructor(private readonly setting: WorkshopKpiPersonReportService) {}

  @Get('workshop-kpi-person-report')
  @ApiOperation({ summary: 'Read whether per-person workshop KPIs are on' })
  @ApiOkResponse({ type: WorkshopKpiPersonReportResponseDto })
  getSetting(): Promise<WorkshopKpiPersonReportResponseDto> {
    return this.setting.get();
  }

  @Put('workshop-kpi-person-report')
  @ApiOperation({ summary: 'Turn per-person workshop KPIs on or off' })
  @ApiOkResponse({ type: WorkshopKpiPersonReportResponseDto })
  updateSetting(
    @Body() dto: UpdateWorkshopKpiPersonReportDto,
  ): Promise<WorkshopKpiPersonReportResponseDto> {
    return this.setting.update(dto);
  }
}
