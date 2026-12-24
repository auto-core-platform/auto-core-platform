import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { ResourceIdPipe } from '../../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { AccountingAllocationBackfillService } from './accounting-allocation-backfill.service.js';
import {
  AccountingAllocationBackfillDto,
  MissingAllocationsDto,
} from './dto/accounting-allocation-backfill.dto.js';

@UseGuards(PermissionGuard)
@Controller(
  'finance/accounting-export-readiness/invoices/:invoiceId/missing-allocations',
)
export class AccountingAllocationBackfillController {
  constructor(
    private readonly backfillService: AccountingAllocationBackfillService,
  ) {}

  @Get()
  @ApiOkResponse({ type: MissingAllocationsDto })
  missing(@Param('invoiceId', ResourceIdPipe) invoiceId: string) {
    return this.backfillService.getMissing(invoiceId);
  }

  @Post()
  @HttpCode(200)
  @ApiOkResponse({ type: MissingAllocationsDto })
  backfill(
    @Param('invoiceId', ResourceIdPipe) invoiceId: string,
    @Body() dto: AccountingAllocationBackfillDto,
  ) {
    return this.backfillService.backfill(invoiceId, dto);
  }
}
