import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { CustomerTransferPaymentService } from './customer-transfer-payment.service.js';
import {
  CustomerTransferCandidatesDto,
  CustomerTransferResultDto,
  RecordCustomerTransferDto,
} from './dto/customer-transfer-payment.dto.js';

@Controller('customers/:customerId/transfer-payments')
@UseGuards(PermissionGuard)
export class CustomerTransferPaymentsController {
  constructor(private readonly transfers: CustomerTransferPaymentService) {}

  @Get('candidates')
  @ApiOperation({
    summary:
      'Open invoices of a customer that a bank transfer can be split over (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: CustomerTransferCandidatesDto })
  candidates(@Param('customerId') customerId: string) {
    return this.transfers.candidates(customerId);
  }

  @Post()
  @ApiOperation({
    summary:
      'Record one bank transfer of a customer on several open invoices (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: CustomerTransferResultDto })
  record(
    @Param('customerId') customerId: string,
    @Body() dto: RecordCustomerTransferDto,
  ) {
    return this.transfers.record(customerId, dto);
  }
}
