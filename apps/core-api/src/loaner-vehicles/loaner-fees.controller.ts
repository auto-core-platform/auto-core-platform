import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ResourceIdPipe } from '../common/pipes/resource-id.pipe.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import {
  LoanerFeeInvoiceDto,
  LoanerFeeWaivedDto,
  OpenLoanerFeeListDto,
  WaiveLoanerFeeDto,
} from './dto/loaner-fee.dto.js';
import { LoanerFeesService } from './loaner-fees.service.js';

@ApiTags('Workshop')
@UseGuards(PermissionGuard)
@Controller('workshop/loaner-fees')
export class LoanerFeesController {
  constructor(private readonly fees: LoanerFeesService) {}

  @Get()
  @ApiOkResponse({ type: OpenLoanerFeeListDto })
  list() {
    return this.fees.listOpen();
  }

  @Post(':id/invoice')
  @ApiCreatedResponse({ type: LoanerFeeInvoiceDto })
  @ApiConflictResponse({ description: 'The cost is no longer open' })
  createInvoice(@Param('id', ResourceIdPipe) id: string) {
    return this.fees.createInvoice(id);
  }

  @Post(':id/waive')
  @ApiCreatedResponse({ type: LoanerFeeWaivedDto })
  @ApiConflictResponse({ description: 'The cost is no longer open' })
  waive(
    @Param('id', ResourceIdPipe) id: string,
    @Body() dto: WaiveLoanerFeeDto,
  ) {
    return this.fees.waive(id, dto.reason);
  }
}
