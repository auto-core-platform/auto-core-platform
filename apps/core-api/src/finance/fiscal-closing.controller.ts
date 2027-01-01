import { Body, Controller, Patch, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { FinanceSettingsQueryDto } from './dto/finance-settings-query.dto.js';
import {
  ClosingDateResponseDto,
  SetClosingDateDto,
} from './dto/fiscal-closing.dto.js';
import { FiscalClosingService } from './fiscal-closing.service.js';

@UseGuards(PermissionGuard)
@Controller('finance/settings/closing-date')
export class FiscalClosingController {
  constructor(private readonly closing: FiscalClosingService) {}

  @Patch()
  @ApiOkResponse({ type: ClosingDateResponseDto })
  setClosingDate(
    @Body() data: SetClosingDateDto,
    @Query() query: FinanceSettingsQueryDto,
  ) {
    return this.closing.setClosingDate(data, query.legal_entity_id);
  }
}
