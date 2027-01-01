import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BankTransactionStatus, InvoiceWriteOffReason } from '@prisma/client';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  Validate,
  ValidateIf,
  ValidateNested,
  ValidatorConstraint,
  type ValidationArguments,
  type ValidatorConstraintInterface,
} from 'class-validator';
import { BANK_MATCH_QUALITIES } from './bank-match-overview.js';
import { BANK_MATCH_REASON } from './bank-match-score.js';
import { PurchaseInvoiceHoldDto } from '../purchase/dto/purchase-invoice-hold.dto.js';
import { VENDOR_CREDIT_NOTE_MAX_AMOUNT } from '../purchase/vendor-credit-note.helpers.js';

export const MAX_ALLOCATIONS = 50;
const MAX_VERSION = 2147483646;
const ALLOCATION_AMOUNT = /^(?:0|[1-9][0-9]{0,7})(?:\.[0-9]{1,2})?$/;
const CONFIRM_SOURCES = ['MANUAL', 'RULES'] as const;

class ConfirmBankAllocationDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  invoiceId!: string;

  @ApiProperty({ example: '120.00', pattern: ALLOCATION_AMOUNT.source })
  @IsString()
  @Matches(ALLOCATION_AMOUNT)
  amount!: string;

  @ApiPropertyOptional({
    enum: InvoiceWriteOffReason,
    description:
      'Write off the rest of this invoice (AUT-2915). Omitted: the rest stays open.',
  })
  @IsOptional()
  @IsEnum(InvoiceWriteOffReason)
  writeOff?: InvoiceWriteOffReason;
}

const BANK_VERSION_MISMATCH = 'BANK_VERSION_MISMATCH';

type VersionFields = { expectedVersion?: number; transactionVersion?: number };

/** The version both field names carry; `expectedVersion` wins (AUT-2598). */
export function bankVersionOf(dto: VersionFields): number {
  return (dto.expectedVersion ?? dto.transactionVersion) as number;
}

/** Both names set must carry the same value. */
@ValidatorConstraint({ name: 'bankVersionAlias', async: false })
class BankVersionAliasConstraint implements ValidatorConstraintInterface {
  validate(_value: unknown, args?: ValidationArguments): boolean {
    const { expectedVersion, transactionVersion } =
      args?.object as VersionFields;
    return (
      expectedVersion === undefined ||
      expectedVersion === null ||
      transactionVersion === undefined ||
      transactionVersion === null ||
      expectedVersion === transactionVersion
    );
  }

  defaultMessage(): string {
    return BANK_VERSION_MISMATCH;
  }
}

/** Optimistic lock of every bank action: `expectedVersion`, with `transactionVersion` as deprecated alias. */
class BankTransactionVersionDto {
  @ApiProperty({
    minimum: 1,
    maximum: MAX_VERSION,
    description: 'Version of the transaction the client saw.',
  })
  @ValidateIf(
    (o: VersionFields) =>
      o.expectedVersion !== undefined || o.transactionVersion == null,
  )
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  expectedVersion!: number;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_VERSION,
    deprecated: true,
    description:
      'Deprecated alias of expectedVersion. With both set, expectedVersion wins and the values must match.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_VERSION)
  @Validate(BankVersionAliasConstraint, {
    context: { summary: BANK_VERSION_MISMATCH, code: BANK_VERSION_MISMATCH },
  })
  transactionVersion?: number;
}

export class ConfirmBankTransactionDto extends BankTransactionVersionDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Allocate the available amount up to the invoice balance. Supply either invoiceId or allocations.',
  })
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional({
    enum: InvoiceWriteOffReason,
    description:
      'With invoiceId: write off the rest after this allocation (AUT-2915). Omitted: the rest stays open.',
  })
  @IsOptional()
  @IsEnum(InvoiceWriteOffReason)
  writeOff?: InvoiceWriteOffReason;

  @ApiPropertyOptional({
    type: [ConfirmBankAllocationDto],
    minItems: 1,
    maxItems: MAX_ALLOCATIONS,
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ALLOCATIONS)
  @ValidateNested({ each: true })
  @Type(() => ConfirmBankAllocationDto)
  allocations?: ConfirmBankAllocationDto[];

  @ApiPropertyOptional({ enum: CONFIRM_SOURCES, default: 'MANUAL' })
  @IsOptional()
  @IsIn(CONFIRM_SOURCES)
  source?: (typeof CONFIRM_SOURCES)[number];

  @ApiPropertyOptional({
    description:
      'AUT-2913: set to book the amount although a transfer of the same amount was recorded on the invoice without a statement.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeRecordedTransfer?: boolean;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-4911: why a bill marked "do not pay" is booked as paid; required for one.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  holdNote?: string;
}

export class LinkBankPaymentDto extends BankTransactionVersionDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Manually recorded transfer to connect to this statement line.',
  })
  @IsUUID()
  paymentId!: string;
}

export class UndoBankTransactionDto extends BankTransactionVersionDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Reverse this allocation. Without an ID, reverse the latest confirmation or restore an ignored transaction.',
  })
  @IsOptional()
  @IsUUID()
  allocationId?: string;

  @ApiPropertyOptional({
    format: 'date',
    example: '2026-12-14',
    description:
      'AUT-4612: booking day of the reversal of an invoice payment, today if omitted. Not before the payment, not in the future, not in a locked period.',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  reversalDate?: string;
}

export class FileBankLegacyItemDto extends BankTransactionVersionDto {
  @ApiProperty({
    format: 'uuid',
    description:
      'Open item of the previous system to file this credit under; nothing is booked.',
  })
  @IsUUID()
  legacyDocumentId!: string;
}

export class ConfirmBankReturnDto extends BankTransactionVersionDto {
  @ApiProperty({
    format: 'uuid',
    description: 'The matched credit the returned direct debit takes back.',
  })
  @IsUUID()
  originalTransactionId!: string;
}

export class IgnoreBankTransactionDto extends BankTransactionVersionDto {
  @ApiProperty({ maxLength: 240 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(240)
  reason!: string;

  @ApiPropertyOptional({
    description:
      'AUT-2925: treat later transfers from the same IBAN and direction the same way.',
  })
  @IsOptional()
  @IsBoolean()
  remember?: boolean;
}

export class FileBankCustomerCreditDto extends BankTransactionVersionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  customerId!: string;
}

export class FileBankSupplierBonusDto extends BankTransactionVersionDto {
  @ApiProperty({
    type: [String],
    description: 'Untouched supplier credit notes that add up to the transfer.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  creditNoteIds!: string[];
}

const fromJson = (value: unknown): unknown => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
};

export class BankBonusLineDto {
  @ApiProperty({ description: 'Gross amount of this tax rate.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(VENDOR_CREDIT_NOTE_MAX_AMOUNT)
  amount!: number;

  @ApiProperty()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  taxRate!: number;
}

/** Multipart fields of a bonus recorded from the supplier's document; the document is the `file` part. */
export class FileBankSupplierBonusDocumentDto extends BankTransactionVersionDto {
  @Type(() => Number)
  declare expectedVersion: number;

  @ApiProperty()
  @IsUUID()
  vendorId!: string;

  @ApiProperty({ description: 'Number printed by the supplier.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  creditNumber!: string;

  @ApiProperty({ example: '2026-12-19' })
  @IsString()
  @MaxLength(10)
  creditDate!: string;

  @ApiProperty({
    type: 'string',
    description: 'JSON array of {amount, taxRate}, one entry per tax rate.',
  })
  @Transform(({ value }: { value: unknown }) => {
    const lines = fromJson(value);
    return Array.isArray(lines)
      ? plainToInstance(BankBonusLineDto, lines)
      : lines;
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique((line: BankBonusLineDto) => line.taxRate)
  @ValidateNested({ each: true })
  lines!: BankBonusLineDto[];

  @ApiPropertyOptional({
    type: 'string',
    description: 'JSON array of ids of credit notes recorded before.',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => fromJson(value))
  @IsArray()
  @ArrayMaxSize(10)
  @IsUUID('all', { each: true })
  creditNoteIds?: string[];
}

export class BankDownPaymentDto extends BankTransactionVersionDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  salesOrderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  workshopOrderId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  vehicleSaleId?: string;
}

export class BankCustomerOrderDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: ['SALES_ORDER', 'WORKSHOP_ORDER', 'VEHICLE_SALE'] })
  kind!: 'SALES_ORDER' | 'WORKSHOP_ORDER' | 'VEHICLE_SALE';

  @ApiProperty()
  label!: string;
}

export class BankCustomerOrdersDto {
  @ApiProperty({ type: [BankCustomerOrderDto] })
  items!: BankCustomerOrderDto[];
}

export class BankIgnoreRuleDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ type: String, nullable: true })
  counterpartyName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  ibanLast4!: string | null;

  @ApiProperty()
  isCredit!: boolean;

  @ApiProperty()
  reason!: string;
}

export class BankIgnoreRulesDto {
  @ApiProperty({ type: [BankIgnoreRuleDto] })
  items!: BankIgnoreRuleDto[];
}

export class UpdateBankIgnoreRuleDto {
  @ApiProperty({ maxLength: 240 })
  @IsString()
  @Matches(/\S/)
  @MaxLength(240)
  reason!: string;
}

export const BANK_RETURN_REASONS = [
  'INVOICE_REFERENCE',
  'SAME_IBAN',
  'SAME_AMOUNT',
] as const;

class BankReturnSuggestionDto {
  @ApiProperty({ format: 'uuid' })
  transactionId!: string;

  @ApiProperty({ description: 'Booking date of the original payment.' })
  bookingDate!: string;

  @ApiProperty()
  amount!: string;

  @ApiProperty({ type: String, nullable: true })
  remitterName!: string | null;

  @ApiProperty({ type: [String] })
  invoiceNumbers!: string[];

  @ApiProperty()
  score!: number;

  @ApiProperty({ enum: BANK_RETURN_REASONS, isArray: true })
  reasons!: (typeof BANK_RETURN_REASONS)[number][];
}

export class BankReturnSuggestionsDto {
  @ApiProperty({ type: [BankReturnSuggestionDto] })
  data!: BankReturnSuggestionDto[];
}

class BankMatchReasonDto {
  @ApiProperty({ enum: BANK_MATCH_REASON })
  code!: (typeof BANK_MATCH_REASON)[keyof typeof BANK_MATCH_REASON];

  @ApiProperty()
  value!: string;
}

class BankWriteOffLimitsDto {
  @ApiProperty({
    description: 'Highest rest (EUR) to write off as Kleinbetrag (AUT-2915).',
  })
  smallAmount!: string;

  @ApiProperty({
    description: 'Highest rest (EUR) of this invoice to write off as Skonto.',
  })
  skontoAmount!: string;
}

/** What a suggestion and a search hit both say about their invoice. */
class BankInvoiceHitDto {
  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({
    description: 'Customer of the invoice, or the vendor of an incoming bill.',
  })
  customerName!: string;

  @ApiProperty({ example: '2026-12-05' })
  invoiceDate!: string;

  @ApiProperty({ example: '2026-12-19' })
  dueDate!: string;
}

class BankSuggestionDto extends BankInvoiceHitDto {
  @ApiProperty()
  outstandingAmount!: string;

  @ApiProperty()
  suggestedAmount!: string;

  @ApiProperty()
  remainingInvoiceAmount!: string;

  @ApiProperty()
  unallocatedTransferAmount!: string;

  @ApiPropertyOptional({ type: BankWriteOffLimitsDto })
  writeOffLimits?: BankWriteOffLimitsDto;

  @ApiProperty()
  score!: number;

  @ApiProperty({ type: [BankMatchReasonDto] })
  reasons!: BankMatchReasonDto[];
}

export const REFERENCED_INVOICE_REASONS = [
  'PAID',
  'CREDITED',
  'CANCELLED',
  'OTHER_ENTITY',
  'FOREIGN_CURRENCY',
  'PAYMENT_PENDING',
  'NO_SITE_ACCESS',
] as const;

export class BankReferencedInvoiceDto {
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'Null for NO_SITE_ACCESS: nothing but the number is disclosed.',
  })
  invoiceId!: string | null;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({ enum: REFERENCED_INVOICE_REASONS })
  reason!: (typeof REFERENCED_INVOICE_REASONS)[number];

  @ApiProperty({ type: [String] })
  creditNoteNumbers!: string[];
}

export class BankRecordedTransferDto {
  @ApiProperty({ format: 'uuid' })
  paymentId!: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty()
  amount!: string;

  @ApiProperty({ example: '2026-11-03', nullable: true, type: String })
  transferDate!: string | null;
}

export class BankLegacyOpenItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  docNo!: string;

  @ApiProperty()
  customerName!: string;

  @ApiProperty()
  remainingAmount!: string;
}

export class BankSuggestionsDto {
  @ApiProperty({ type: [BankSuggestionDto] })
  data!: BankSuggestionDto[];

  @ApiProperty({
    type: [BankRecordedTransferDto],
    description:
      'AUT-2913: transfers recorded by hand on a named invoice with the same amount; linking books nothing again.',
  })
  recordedTransfers!: BankRecordedTransferDto[];

  @ApiProperty({ type: [BankReferencedInvoiceDto] })
  referencedInvoices!: BankReferencedInvoiceDto[];

  @ApiProperty({
    type: [BankLegacyOpenItemDto],
    description:
      'AUT-2978: open items of the previous system named in the reference; only with legacy_open_item.read.',
  })
  legacyOpenItems!: BankLegacyOpenItemDto[];
}

class BankAllocationDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  amount!: string;
}

export class BankTransactionActionDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ enum: BankTransactionStatus })
  status!: BankTransactionStatus;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  unallocatedAmount!: string;

  @ApiProperty({ type: [BankAllocationDto] })
  allocations!: BankAllocationDto[];
}

export class BankCandidatesQueryDto {
  @ApiPropertyOptional({ maxLength: 60 })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

class BankCandidateDto extends BankInvoiceHitDto {
  @ApiProperty()
  outstandingAmount!: string;

  @ApiProperty()
  suggestedAmount!: string;

  @ApiPropertyOptional({ type: BankWriteOffLimitsDto })
  writeOffLimits?: BankWriteOffLimitsDto;

  @ApiPropertyOptional({
    type: () => PurchaseInvoiceHoldDto,
    nullable: true,
    description: 'Active "do not pay" mark of an incoming bill (AUT-4911).',
  })
  hold?: PurchaseInvoiceHoldDto | null;

  @ApiPropertyOptional({
    description: 'Booking this debit pays the held part: `holdNote` is needed.',
  })
  holdNoteRequired?: boolean;
}

export class BankCandidatesDto {
  @ApiProperty({ type: [BankCandidateDto] })
  data!: BankCandidateDto[];
}

class BankMatchOverviewInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  invoiceId!: string;

  @ApiProperty()
  invoiceNumber!: string;

  @ApiProperty({ description: 'Customer, or vendor for a debit.' })
  customerName!: string;

  @ApiProperty()
  outstandingAmount!: string;
}

class BankMatchOverviewItemDto {
  @ApiProperty({ format: 'uuid' })
  transactionId!: string;

  @ApiProperty({ description: 'Version to pass to confirm.' })
  version!: number;

  @ApiProperty({
    enum: BANK_MATCH_QUALITIES,
    description:
      'UNAMBIGUOUS: invoice number and amount match and no other hit is equally good.',
  })
  quality!: (typeof BANK_MATCH_QUALITIES)[number];

  @ApiProperty({ example: '2026-11-10' })
  bookingDate!: string;

  @ApiProperty({ type: String, nullable: true })
  remitterName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  referenceText!: string | null;

  @ApiProperty()
  isCredit!: boolean;

  @ApiProperty({ description: 'Amount still to allocate.' })
  amount!: string;

  @ApiProperty({
    type: BankMatchOverviewInvoiceDto,
    nullable: true,
    description: 'Set only when the match is unambiguous.',
  })
  match!: BankMatchOverviewInvoiceDto | null;
}

export class BankMatchOverviewDto {
  @ApiProperty({ type: [BankMatchOverviewItemDto] })
  data!: BankMatchOverviewItemDto[];
}
