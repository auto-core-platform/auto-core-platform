import { BadDebtEntryDto } from './bad-debt.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class FiscalReceiptSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  providerReceiptId!: string;

  @ApiProperty()
  receiptType!: string;

  @ApiProperty()
  state!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  receiptNumber!: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  timeSignature!: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  cashRegisterSerialNumber!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  qrCodeData!: string | null;

  @ApiPropertyOptional({ type: Boolean, nullable: true })
  signed!: boolean | null;

  @ApiPropertyOptional({ type: [String], nullable: true })
  hints!: string[] | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  providerRequestId!: string | null;
}

export class SettlementPaymentSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  idempotencyKey!: string;

  @ApiProperty()
  status!: string;

  @ApiProperty()
  method!: string;

  @ApiProperty()
  amount!: string;

  @ApiProperty()
  currency!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  externalReceiptNumber!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  externalReceiptDate!: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Display name of the user who recorded the payment (GET only).',
  })
  recordedByName?: string | null;

  @ApiProperty({ type: [FiscalReceiptSummaryDto] })
  fiscalReceipts!: FiscalReceiptSummaryDto[];
}

class PaymentWriteOffDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['SKONTO', 'SMALL_AMOUNT'] })
  reason!: string;

  @ApiProperty()
  amount!: string;

  @ApiProperty()
  net!: string;

  @ApiProperty({ description: 'VAT correction contained in the amount.' })
  tax!: string;

  @ApiProperty({ description: 'Booking date of the payment (YYYY-MM-DD).' })
  bookedOn!: string;

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({ type: String, nullable: true })
  createdByName!: string | null;

  @ApiProperty({ description: 'Taken back with the bank allocation.' })
  reversed!: boolean;

  @ApiProperty({ description: 'Company that issues the correction receipt.' })
  issuerName!: string;

  @ApiProperty({ type: String, nullable: true })
  issuerVatId!: string | null;

  @ApiProperty({
    description:
      'Margin-scheme invoice: the customer receipt shows neither net nor VAT.',
  })
  marginScheme!: boolean;

  @ApiProperty({ type: String, nullable: true })
  marginSchemeLegalNote!: string | null;
}

class BankPaymentHistoryItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ enum: ['BANK_TRANSFER', 'CASH', 'CARD'] })
  method!: string;

  @ApiProperty({ enum: ['SETTLED', 'SETTLED_EXTERNAL', 'REVERSED'] })
  status!: string;

  @ApiProperty()
  amount!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    enum: ['BANK_TRANSFER', 'CASH', 'CARD'],
    description:
      'AUT-4490: credit payouts only; null = not recorded (older payouts).',
  })
  payoutWay?: string | null;

  @ApiPropertyOptional({
    description:
      'AUT-4490: a signed register movement; corrected in the cash book only.',
  })
  viaRegister?: boolean;

  @ApiProperty()
  currency!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-14',
    description: 'Booking date of the bank transaction (YYYY-MM-DD).',
  })
  bookingDate!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Internal bank reference of the transaction, or the external cash receipt number. Never the payment purpose, payer name or counter-account IBAN.',
  })
  reference!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Bank transaction of this payment, for the deep link.',
  })
  bankTransactionId!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['UNMATCHED', 'MATCHED', 'IGNORED'],
    description: 'Current status of that transaction (the list tab it is in).',
  })
  bankTransactionStatus!: string | null;

  @ApiProperty({
    description: 'True for a transfer recorded by hand without a statement.',
  })
  manual!: boolean;

  @ApiPropertyOptional({
    description: 'True for a reservation deposit credited at invoice issue.',
  })
  deposit?: boolean;

  @ApiProperty({ type: String, nullable: true })
  reversalReason!: string | null;

  @ApiPropertyOptional({
    type: PaymentWriteOffDto,
    description: 'Rest written off with this allocation (AUT-2915).',
  })
  writeOff?: PaymentWriteOffDto;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Display name of the user who reversed a cash or card payment.',
  })
  reversedByName?: string | null;
}

export class SettlementResponseDto {
  @ApiProperty()
  invoiceId!: string;

  @ApiProperty()
  invoiceStatus!: string;

  @ApiPropertyOptional({
    enum: [
      'OFF',
      'UNKNOWN',
      'REQUIRED_EXTERNAL_KASSE',
      'REQUIRED_ACP_RKSV',
      'REQUIRED_ACP_TSE',
    ],
  })
  rksvMode?: string;

  @ApiPropertyOptional({
    type: String,
    enum: [
      'ACP_COUNTRY',
      'ACP_VAT_RATE',
      'ACP_REGISTER_NOT_READY',
      'ACP_TEST_REGISTER',
    ],
    nullable: true,
    description:
      "Why ACP's own fiscalisation cannot take a cash or card payment for this invoice. Set on GET only.",
  })
  fiscalisationBlocker?: string | null;

  @ApiPropertyOptional({
    description:
      'Cash and card are taken in the cash register screen. Set on GET only.',
  })
  usesCashRegister?: boolean;

  @ApiPropertyOptional({ example: 'Europe/Vienna' })
  siteTimezone?: string;

  @ApiPropertyOptional({
    description:
      'Amount still collectable: gross minus finalized credit notes minus settled payments (never negative). Set on GET only.',
  })
  outstanding?: string;

  @ApiPropertyOptional({
    description:
      'Customer credit of this invoice (paid beyond gross minus credit notes), the cap for a payout or offset. Set on GET only.',
  })
  invoiceCredit?: string;

  @ApiPropertyOptional({
    description:
      'AUT-4237: still written off as bad debt; a payment up to the open amount plus this is accepted.',
  })
  badDebtOpen?: string;

  @ApiPropertyOptional({
    description:
      'AUT-4237: false for down payment invoices, which cannot be written off. Set on GET only.',
  })
  badDebtPossible?: boolean;

  @ApiPropertyOptional({ type: [BadDebtEntryDto] })
  badDebts?: BadDebtEntryDto[];

  @ApiPropertyOptional({
    type: SettlementPaymentSummaryDto,
    nullable: true,
    description:
      'The most recent individual payment. Its amount is the value of that payment.',
  })
  payment!: SettlementPaymentSummaryDto | null;

  @ApiPropertyOptional({
    type: [BankPaymentHistoryItemDto],
    description:
      'Payment history: all bank allocations plus external and reversed cash/card payments. Sum SETTLED entries for the active bank payment total.',
  })
  bankPayments?: BankPaymentHistoryItemDto[];
}
