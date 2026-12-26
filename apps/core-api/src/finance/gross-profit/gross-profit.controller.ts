import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import {
  GrossProfitQueryDto,
  GrossProfitReportDto,
} from './gross-profit.dto.js';
import { GrossProfitService } from './gross-profit.service.js';

@UseGuards(PermissionGuard)
@Controller('finance')
export class GrossProfitController {
  constructor(private readonly grossProfit: GrossProfitService) {}

  @Get('gross-profit')
  @ApiOkResponse({ type: GrossProfitReportDto })
  getReport(@Query() query: GrossProfitQueryDto) {
    return this.grossProfit.getReport(query);
  }
}
