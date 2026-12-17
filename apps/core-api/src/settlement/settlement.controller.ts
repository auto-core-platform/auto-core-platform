import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { ApiOkResponse, ApiOperation } from '@nestjs/swagger';
import { SettlementService } from './settlement.service.js';
import {
  CancelFiscalReceiptDto,
  RecordSettlementDto,
  ReconcileSettlementDto,
} from './dto/record-settlement.dto.js';
import { SettlementResponseDto } from './dto/settlement-response.dto.js';
import {
  RecordTransferPaymentDto,
  ReverseTransferPaymentDto,
} from './dto/transfer-payment.dto.js';
import { TransferPaymentService } from './transfer-payment.service.js';

@Controller('invoices')
@UseGuards(PermissionGuard)
export class SettlementController {
  constructor(
    private readonly settlementService: SettlementService,
    private readonly transferPayments: TransferPaymentService,
  ) {}

  @Get(':id/settlement')
  @ApiOperation({
    summary: 'Get settlement state for an invoice (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  getSettlement(@Param('id') id: string) {
    return this.settlementService.getSettlement(id);
  }

  @Post(':id/settlement')
  @ApiOperation({
    summary: 'Record full settlement for an issued invoice (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  recordSettlement(@Param('id') id: string, @Body() dto: RecordSettlementDto) {
    return this.settlementService.recordSettlement(id, dto);
  }

  @Post(':id/transfer-payments')
  @ApiOperation({
    summary:
      'Record a bank transfer without a statement on an open invoice (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  recordTransferPayment(
    @Param('id') id: string,
    @Body() dto: RecordTransferPaymentDto,
  ) {
    return this.transferPayments.record(id, dto);
  }

  @Post(':id/transfer-payments/:paymentId/reverse')
  @ApiOperation({
    summary: 'Reverse a manual transfer with a reason (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  reverseTransferPayment(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReverseTransferPaymentDto,
  ) {
    return this.transferPayments.reverse(id, paymentId, dto);
  }

  @Post(':id/settlement/reconcile')
  @ApiOperation({
    summary: 'Reconcile PENDING/UNKNOWN fiscal receipt (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  reconcileSettlement(
    @Param('id') id: string,
    @Body() dto: ReconcileSettlementDto,
  ) {
    return this.settlementService.reconcileSettlement(id, dto);
  }
}

@Controller('fiscal-receipts')
@UseGuards(PermissionGuard)
export class FiscalReceiptsController {
  constructor(private readonly settlementService: SettlementService) {}

  @Post(':id/cancellation')
  @ApiOperation({ summary: 'Sign fiscal cancellation receipt (OWNER/ADMIN)' })
  @ApiOkResponse({ type: SettlementResponseDto })
  cancelFiscalReceipt(
    @Param('id') id: string,
    @Body() dto: CancelFiscalReceiptDto,
  ) {
    return this.settlementService.cancelFiscalReceipt(id, dto);
  }
}
