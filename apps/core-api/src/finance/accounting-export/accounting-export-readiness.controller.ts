import { PermissionGuard } from '../../permissions/permission.guard.js';
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { AccountingExportReadinessService } from './accounting-export-readiness.service.js';
import {
  AccountingExportReadinessQueryDto,
  AccountingExportReadinessResponseDto,
} from './dto/accounting-export-readiness.dto.js';
import {
  AccountingExportDraftCountsDto,
  AccountingExportDraftsQueryDto,
} from './dto/accounting-export-drafts.dto.js';

@UseGuards(PermissionGuard)
@Controller('finance/accounting-export-readiness')
export class AccountingExportReadinessController {
  constructor(
    private readonly accountingExportReadinessService: AccountingExportReadinessService,
  ) {}

  @Get('drafts')
  @ApiOkResponse({ type: AccountingExportDraftCountsDto })
  drafts(@Query() query: AccountingExportDraftsQueryDto) {
    return this.accountingExportReadinessService.getDraftCounts(query);
  }

  @Get()
  @ApiOkResponse({ type: AccountingExportReadinessResponseDto })
  readiness(@Query() query: AccountingExportReadinessQueryDto) {
    return this.accountingExportReadinessService.getReadiness(query);
  }
}
