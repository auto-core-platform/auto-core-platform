import { Body, Controller, Get, Put, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  UpdateWorkshopKpiTargetsDto,
  WorkshopKpiTargetsQueryDto,
  WorkshopKpiTargetsResponseDto,
} from './dto/workshop-kpi-targets.dto.js';
import { WorkshopKpiTargetsService } from './workshop-kpi-targets.service.js';

@ApiTags('Workshop reports')
@UseGuards(PermissionGuard)
@Controller('reports')
export class WorkshopKpiTargetsController {
  constructor(private readonly targets: WorkshopKpiTargetsService) {}

  @Get('workshop-kpi-targets')
  @ApiOperation({ summary: 'Read the KPI target values of a site' })
  @ApiOkResponse({ type: WorkshopKpiTargetsResponseDto })
  getTargets(
    @Query() query: WorkshopKpiTargetsQueryDto,
  ): Promise<WorkshopKpiTargetsResponseDto> {
    return this.targets.getTargets(query.siteId);
  }

  @Put('workshop-kpi-targets')
  @ApiOperation({ summary: 'Set or clear the KPI target values of a site' })
  @ApiOkResponse({ type: WorkshopKpiTargetsResponseDto })
  updateTargets(
    @Query() query: WorkshopKpiTargetsQueryDto,
    @Body() dto: UpdateWorkshopKpiTargetsDto,
  ): Promise<WorkshopKpiTargetsResponseDto> {
    return this.targets.updateTargets(query.siteId, dto);
  }
}
