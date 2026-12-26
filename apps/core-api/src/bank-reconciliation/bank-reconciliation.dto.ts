import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BankTransactionStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { ListCursorPageMetaDto } from '../common/dto/list-cursor-response.dto.js';
import {
  IsCalendarDate,
  IsNotBeforeDate,
} from '../common/validation/calendar-date.js';
import {
  BANK_MATCH_QUALITIES,
  type BankMatchQuality,
} from './bank-match-overview.js';

export class BankImportWarningDto {
  @ApiProperty({ enum: ['future_date'] })
  code!: 'future_date';

  @ApiProperty({ description: '1-based position of the entry in the file.' })
  entry!: number;

  @ApiProperty()
  bankRef!: string;

  @ApiProperty({ example: '2027-01-15' })
  bookingDate!: string;
}

export class BankStatementImportResponseDto {
  @ApiProperty({ format: 'uuid' })
  importId!: string;

  @ApiProperty({ format: 'uuid' })
  legalEntityId!: string;

  @ApiProperty()
  receivingIban!: string;

  @ApiProperty({ type: String, nullable: true })
  statementId!: string | null;

  @ApiProperty()
  format!: string;

  @ApiProperty()
  totalEntries!: number;

  @ApiProperty()
  creditEntries!: number;

  @ApiProperty()
  debitEntries!: number;

  @ApiProperty()
  importedCount!: number;

  @ApiProperty()
  importedCreditCount!: number;

  @ApiProperty()
  importedDebitCount!: number;

  @ApiProperty({ description: 'Returned direct debits (AUT-2912), open work.' })
  importedReturnDebitCount!: number;

  @ApiProperty()
  duplicateCount!: number;

  @ApiProperty({ description: 'Entries of 0.00 EUR, skipped on import.' })
  skippedZeroCount!: number;

  @ApiProperty({
    description: 'Entries booked later than today + 1 day, skipped on import.',
  })
  rejectedFutureCount!: number;

  @ApiProperty({ type: () => [BankImportWarningDto] })
  warnings!: BankImportWarningDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    example: '3900.00',
    description:
      'Closing balance minus opening balance plus entries; null without both balances.',
  })
  balanceDifference!: string | null;

  @ApiProperty({ description: 'Pending entries (PDNG), not imported.' })
  skippedPendingCount!: number;

  @ApiProperty()
  deduplicated!: boolean;
}

export class BankTransactionAllocationDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Payment id; pass as allocationId to undo.',
  })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  invoice_id!: string;

  @ApiProperty({ type: String, nullable: true })
  invoice_number!: string | null;

  @ApiProperty({ type: String, nullable: true })
  customer_name!: string | null;

  @ApiProperty({ example: '204.00' })
  amount!: string;

  @ApiProperty({ type: String, nullable: true })
  confirmed_by_name!: string | null;

  @ApiProperty()
  confirmed_at!: string;

  @ApiProperty({
    description:
      'AUT-2913: a transfer recorded by hand and linked to this line; undo only removes the link.',
  })
  recorded_transfer!: boolean;
}

export class BankTransactionItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  legal_entity_id!: string;

  @ApiProperty({ format: 'uuid' })
  import_id!: string;

  @ApiProperty()
  receiving_iban!: string;

  @ApiProperty({ example: '2026-11-10' })
  booking_date!: string;

  @ApiProperty({ type: String, nullable: true, example: '2026-11-10' })
  value_date!: string | null;

  @ApiProperty({ example: '1250.50' })
  amount!: string;

  @ApiProperty({ example: 'EUR' })
  currency!: string;

  @ApiProperty()
  is_credit!: boolean;

  @ApiProperty()
  non_eur!: boolean;

  @ApiProperty({ type: String, nullable: true })
  remitter_name!: string | null;

  @ApiProperty({ type: String, nullable: true })
  remitter_iban_last4!: string | null;

  @ApiProperty({ type: String, nullable: true })
  reference_text!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Payments of a collective booking kept as one row (AUT-2911); null otherwise.',
  })
  collective_count!: number | null;

  @ApiProperty()
  bank_ref!: string;

  @ApiProperty({
    enum: BankTransactionStatus,
    enumName: 'BankTransactionStatus',
  })
  status!: BankTransactionStatus;

  @ApiProperty()
  version!: number;

  @ApiProperty({ example: '204.00' })
  allocated_amount!: string;

  @ApiProperty({ example: '47.40' })
  unallocated_amount!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Amount of the allocation an undo would reverse.',
  })
  latest_allocation_amount!: string | null;

  @ApiProperty({ type: String, nullable: true })
  latest_allocation_invoice_number!: string | null;

  @ApiProperty({ description: 'Returned direct debit (RvslInd), AUT-2912.' })
  is_return_debit!: boolean;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'The credit this return debit was confirmed against.',
  })
  returns_transaction_id!: string | null;

  @ApiProperty({ type: [BankTransactionAllocationDto] })
  allocations!: BankTransactionAllocationDto[];

  @ApiProperty()
  createdAt!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Reason given when a credit was manually ignored.',
  })
  ignored_reason!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Email of the user who ignored the credit.',
  })
  ignored_by!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'When the credit was ignored (ISO timestamp).',
  })
  ignored_at!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'AUT-2978: document number when filed under an open item of the previous system.',
  })
  ignored_legacy_doc_no!: string | null;

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'The return debit that took this payment back (AUT-2912); then the credit is settled, not restorable.',
  })
  ignored_return_debit_id!: string | null;

  @ApiProperty({
    type: String,
    enum: ['CUSTOMER_CREDIT', 'SUPPLIER_BONUS'],
    nullable: true,
    description:
      'AUT-2925: the credit was kept as customer credit or as a supplier bonus.',
  })
  ignored_filed_as!: 'CUSTOMER_CREDIT' | 'SUPPLIER_BONUS' | null;
}

/** Filters shared by the transaction list and its summary. */
export class BankTransactionFilterQueryDto {
  @ApiPropertyOptional({
    maxLength: 200,
    description:
      'Name, reference, bank reference, number or customer of an allocated invoice, or exact amount (transaction, allocation or open remainder); terms are ANDed.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ example: '2026-11-01' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  dateFrom?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  @IsNotBeforeDate('dateFrom')
  dateTo?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  legal_entity_id?: string;

  @ApiPropertyOptional({
    description: 'AUT-2922: only transactions of this receiving account.',
    maxLength: 42,
  })
  @IsOptional()
  @IsString()
  @MaxLength(42)
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : value,
  )
  receiving_iban?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'AUT-2931: only this transaction (deep link from an invoice).',
  })
  @IsOptional()
  @IsUUID()
  transaction_id?: string;
}

export class BankTransactionSummaryDto {
  @ApiProperty()
  unmatchedCount!: number;

  @ApiProperty({
    example: '2326.80',
    description: 'Sum of the credit amounts not yet allocated.',
  })
  unmatchedOpenAmount!: string;

  @ApiProperty({
    description:
      'Open transactions in a foreign currency; their amounts are not in the sum.',
  })
  unmatchedForeignCount!: number;

  @ApiProperty()
  matchedCount!: number;

  @ApiProperty()
  ignoredCount!: number;

  @ApiProperty({
    description:
      'Matched credits with an open remainder not yet handled in accounting (follow-up).',
  })
  followUpCount!: number;
}

export class ListBankTransactionsQueryDto extends BankTransactionFilterQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === '' ? undefined : Number(value),
  )
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({
    enum: BankTransactionStatus,
    enumName: 'BankTransactionStatus',
  })
  @IsOptional()
  @IsEnum(BankTransactionStatus)
  status?: BankTransactionStatus;

  @ApiPropertyOptional({
    description:
      'With status UNMATCHED: also list MATCHED credits that still have an unallocated remainder.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includePartial?: boolean;

  @ApiPropertyOptional({
    description:
      'Follow-up filter: matched credits with an open remainder not yet handled in accounting.',
  })
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  followUp?: boolean;

  @ApiPropertyOptional({
    enum: ['CREDIT', 'DEBIT'],
    description:
      'Only credits (incoming) or only debits (outgoing, skipped on import).',
  })
  @IsOptional()
  @IsIn(['CREDIT', 'DEBIT'])
  direction?: 'CREDIT' | 'DEBIT';

  @ApiPropertyOptional({
    enum: BANK_MATCH_QUALITIES,
    description:
      'AUT-2924: with status UNMATCHED, only open payments of this match quality.',
  })
  @IsOptional()
  @IsIn(BANK_MATCH_QUALITIES)
  match?: BankMatchQuality;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}

export class ListBankTransactionsResponseDto {
  @ApiProperty({ type: [BankTransactionItemDto] })
  data!: BankTransactionItemDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class BookingPeriodDto {
  @ApiProperty({ example: '2026-12-01' })
  from!: string;

  @ApiProperty({ example: '2026-12-05' })
  to!: string;
}

export class BankStatementImportItemDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  legal_entity_id!: string;

  @ApiProperty()
  receiving_iban!: string;

  @ApiProperty()
  file_name!: string;

  @ApiProperty({ type: String, nullable: true })
  statement_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  uploaded_by!: string | null;

  @ApiProperty()
  imported_count!: number;

  @ApiProperty()
  duplicate_count!: number;

  @ApiProperty()
  skipped_zero_count!: number;

  @ApiProperty()
  rejected_future_count!: number;

  @ApiProperty({ description: 'Pending entries (PDNG), not imported.' })
  skipped_pending_count!: number;

  @ApiProperty({ type: () => [BankImportWarningDto] })
  warnings!: BankImportWarningDto[];

  @ApiProperty()
  total_entries!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-01',
    description: 'Earliest booking date of the import; null without entries.',
  })
  booking_from!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-05' })
  booking_to!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '1000.00' })
  opening_balance!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '5000.00' })
  closing_balance!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '3900.00',
    description: 'Closing balance minus opening balance plus entries.',
  })
  balance_difference!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Opening balance minus the previous closing balance when they differ: a statement is missing.',
  })
  balance_break!: string | null;

  @ApiProperty()
  createdAt!: string;
}

export class ListBankStatementImportsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Transform(({ value }) =>
    value === undefined || value === '' ? undefined : Number(value),
  )
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ description: 'Normalized receiving IBAN.' })
  @IsOptional()
  @IsString()
  receiving_iban?: string;
}

export class ListBankStatementImportsResponseDto {
  @ApiProperty({ type: [BankStatementImportItemDto] })
  data!: BankStatementImportItemDto[];

  @ApiProperty({ type: ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class BankImportBalanceIssueDto {
  @ApiProperty({ format: 'uuid' })
  import_id!: string;

  @ApiProperty({
    enum: ['DIFFERENCE', 'MISSING_STATEMENT'],
    description:
      'Balances and entries of one statement differ, or it does not continue the previous one.',
  })
  kind!: 'DIFFERENCE' | 'MISSING_STATEMENT';

  @ApiProperty({ type: String, nullable: true })
  booking_from!: string | null;

  @ApiProperty({ type: String, nullable: true })
  booking_to!: string | null;

  @ApiProperty({ example: '3900.00' })
  amount!: string;
}

export class BankImportAccountDto {
  @ApiProperty({ format: 'uuid' })
  legal_entity_id!: string;

  @ApiProperty()
  receiving_iban!: string;

  @ApiProperty({ type: BankStatementImportItemDto })
  last_import!: BankStatementImportItemDto;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '2026-12-05',
    description: 'Latest booking date across all imports of the account.',
  })
  booked_until!: string | null;

  @ApiProperty({ type: [BookingPeriodDto] })
  gaps!: BookingPeriodDto[];

  @ApiProperty({ type: [BankImportBalanceIssueDto] })
  balance_issues!: BankImportBalanceIssueDto[];
}

export class BankImportAccountsResponseDto {
  @ApiProperty({ type: [BankImportAccountDto] })
  data!: BankImportAccountDto[];
}
