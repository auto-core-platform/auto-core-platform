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
  AdvanceCandidatesDto,
  RecordAdvanceOffsetDto,
  RecordCreditOffsetDto,
  RecordCreditPayoutDto,
  ConfirmableTransferPaymentDto,
  ReverseRecordedTransferDto,
  ReverseTransferPaymentDto,
} from './dto/transfer-payment.dto.js';
import { CreditPayoutOptionsDto } from './dto/credit-payout-options.dto.js';
import { CustomerCreditMovementService } from './customer-credit-movement.service.js';
import { TransferPaymentService } from './transfer-payment.service.js';

@Controller('invoices')
@UseGuards(PermissionGuard)
export class SettlementController {
  constructor(
    private readonly settlementService: SettlementService,
    private readonly transferPayments: TransferPaymentService,
    private readonly creditMovements: CustomerCreditMovementService,
  ) {}

  @Get(':id/settlement')
  @ApiOperation({
    summary:
      'Get settlement state for an invoice (OWNER/ADMIN/ACCOUNTING, or SALES with the payment right)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  getSettlement(@Param('id') id: string) {
    return this.settlementService.getSettlement(id);
  }

  @Post(':id/settlement')
  @ApiOperation({
    summary:
      'Record a cash or card payment, full or part, on an issued invoice (OWNER/ADMIN; SALES with the payment right)',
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
    @Body() dto: ConfirmableTransferPaymentDto,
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
    @Body() dto: ReverseRecordedTransferDto,
  ) {
    return this.transferPayments.reverse(id, paymentId, dto);
  }

  @Post(':id/settlement/:paymentId/reverse')
  @ApiOperation({
    summary:
      'Reverse a cash or card payment of an external cash register with a reason (OWNER/ADMIN)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  reverseExternalSettlement(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReverseTransferPaymentDto,
  ) {
    return this.transferPayments.reverseExternal(id, paymentId, dto);
  }

  @Post(':id/credit-payouts')
  @ApiOperation({
    summary:
      'Record the payout of customer credit of an invoice (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  recordCreditPayout(
    @Param('id') id: string,
    @Body() dto: RecordCreditPayoutDto,
  ) {
    return this.creditMovements.payout(id, dto);
  }

  @Get(':id/credit-payout-options')
  @ApiOperation({
    summary:
      'How the customer paid and which registers can pay out (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: CreditPayoutOptionsDto })
  creditPayoutOptions(@Param('id') id: string) {
    return this.creditMovements.payoutOptions(id);
  }

  @Get(':id/credit-offset-candidates')
  @ApiOperation({
    summary:
      'Open invoices of the same customer that can take the credit (OWNER/ADMIN/ACCOUNTING)',
  })
  creditOffsetCandidates(@Param('id') id: string) {
    return this.creditMovements.offsetCandidates(id);
  }

  @Post(':id/credit-offsets')
  @ApiOperation({
    summary:
      'Offset customer credit against an open invoice of the same customer (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  recordCreditOffset(
    @Param('id') id: string,
    @Body() dto: RecordCreditOffsetDto,
  ) {
    return this.creditMovements.offset(id, dto);
  }

  @Get(':id/customer-advances')
  @ApiOperation({
    summary:
      'Customer credit without an invoice that can pay this one (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: AdvanceCandidatesDto })
  advanceCandidates(@Param('id') id: string) {
    return this.creditMovements.advanceCandidates(id);
  }

  @Post(':id/customer-advances/:advanceId/offset')
  @ApiOperation({
    summary:
      'Offset customer credit without an invoice (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  recordAdvanceOffset(
    @Param('id') id: string,
    @Param('advanceId') advanceId: string,
    @Body() dto: RecordAdvanceOffsetDto,
  ) {
    return this.creditMovements.offsetAdvance(id, advanceId, dto);
  }

  @Post(':id/credit-movements/:paymentId/reverse')
  @ApiOperation({
    summary:
      'Reverse a credit payout or offset with a reason (OWNER/ADMIN/ACCOUNTING)',
  })
  @ApiOkResponse({ type: SettlementResponseDto })
  reverseCreditMovement(
    @Param('id') id: string,
    @Param('paymentId') paymentId: string,
    @Body() dto: ReverseTransferPaymentDto,
  ) {
    return this.creditMovements.reverse(id, paymentId, dto);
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
