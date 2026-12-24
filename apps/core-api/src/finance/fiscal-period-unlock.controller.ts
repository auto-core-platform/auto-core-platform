import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseFilters,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { FinanceSettingsQueryDto } from './dto/finance-settings-query.dto.js';
import {
  FiscalPeriodUnlockPreviewDto,
  FiscalPeriodUnlockPreviewQueryDto,
  FiscalPeriodUnlockResultDto,
  UnlockFiscalPeriodDto,
} from './dto/fiscal-period-unlock.dto.js';
import { FiscalPeriodUnlockForbiddenFilter } from './fiscal-period-unlock-forbidden.filter.js';
import { FiscalPeriodUnlockService } from './fiscal-period-unlock.service.js';

@UseGuards(PermissionGuard)
@UseFilters(FiscalPeriodUnlockForbiddenFilter)
@Controller('finance/period-unlock')
export class FiscalPeriodUnlockController {
  constructor(private readonly unlocks: FiscalPeriodUnlockService) {}

  @Get()
  @ApiOkResponse({ type: FiscalPeriodUnlockPreviewDto })
  preview(@Query() query: FiscalPeriodUnlockPreviewQueryDto) {
    return this.unlocks.preview(query.legal_entity_id, query.new_lock_date);
  }

  @Post()
  @HttpCode(200)
  @ApiOkResponse({ type: FiscalPeriodUnlockResultDto })
  unlock(
    @Body() data: UnlockFiscalPeriodDto,
    @Query() query: FinanceSettingsQueryDto,
  ) {
    return this.unlocks.unlock(data, query.legal_entity_id);
  }
}
