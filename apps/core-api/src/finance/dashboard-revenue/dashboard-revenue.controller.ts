import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { DashboardRevenueResponseDto } from './dashboard-revenue.dto.js';
import { DashboardRevenueService } from './dashboard-revenue.service.js';

@ApiTags('finance')
@UseGuards(PermissionGuard)
@Controller('finance/dashboard-revenue')
export class DashboardRevenueController {
  constructor(private readonly revenue: DashboardRevenueService) {}

  @Get()
  @ApiOperation({
    summary: 'Net revenue month to date and same period of the previous month',
  })
  @ApiOkResponse({ type: DashboardRevenueResponseDto })
  summary() {
    return this.revenue.summary();
  }
}
