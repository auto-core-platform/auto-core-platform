import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

const MONEY = /^\d{1,9}(\.\d{1,2})?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class AmountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty({ example: '100.00' })
  @Matches(MONEY)
  amount!: string;
}

export class CashTransferDto extends AmountDto {
  @ApiProperty({
    enum: ['OUT', 'IN'],
    description: 'Out of the till or into it.',
  })
  @IsIn(['OUT', 'IN'])
  direction!: 'OUT' | 'IN';

  @ApiProperty({
    enum: ['BANK', 'SAFE', 'REGISTER'],
    description:
      'Destination or source. REGISTER moves to another till (OUT only).',
  })
  @IsIn(['BANK', 'SAFE', 'REGISTER'])
  counterparty!: 'BANK' | 'SAFE' | 'REGISTER';

  @ApiPropertyOptional()
  @ValidateIf((dto: CashTransferDto) => dto.counterparty === 'REGISTER')
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  targetRegisterId?: string;
}

export class CashExpenseBookingDto extends AmountDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  purpose!: string;

  @ApiProperty({
    example: '19',
    description: 'VAT rate of the voucher, percent.',
  })
  @IsIn(['0', '7', '10', '13', '19', '20'])
  vatRate!: string;

  @ApiPropertyOptional({ description: 'Set when a second person confirmed.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  approvalId?: string;
}

export class CashExpenseUploadDto extends CashExpenseBookingDto {
  @ApiProperty({ type: 'string', format: 'binary' })
  @IsOptional()
  voucher?: unknown;
}

export class CashOtherIncomeDto extends AmountDto {
  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  reason!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  approvalId?: string;
}

export class CashPrivateMovementDto extends AmountDto {
  @ApiProperty({ enum: ['DEPOSIT', 'WITHDRAWAL'] })
  @IsIn(['DEPOSIT', 'WITHDRAWAL'])
  kind!: 'DEPOSIT' | 'WITHDRAWAL';
}

export class OldDocumentDto {
  @ApiProperty({ description: 'Number of the old-system invoice.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  number!: string;

  @ApiProperty({ format: 'date' })
  @IsDateString({ strict: true })
  @Matches(DAY)
  date!: string;

  @ApiProperty({ example: '250.00' })
  @Matches(MONEY)
  amount!: string;
}

export class OldPaymentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  customerName!: string;

  @ApiProperty({ type: [OldDocumentDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => OldDocumentDto)
  documents!: OldDocumentDto[];

  @ApiProperty({ enum: ['CASH', 'CARD'] })
  @IsIn(['CASH', 'CARD'])
  tender!: 'CASH' | 'CARD';

  @ApiPropertyOptional({
    description: 'An old number that was already paid is taken again.',
  })
  @IsOptional()
  @IsBoolean()
  confirmAlreadyPaid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  amlConfirmed?: boolean;
}

export class OldPayoutDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(140)
  customerName!: string;

  @ApiProperty({ description: 'Credit note issued by accounting.' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  creditNoteNumber!: string;

  @ApiProperty({ format: 'date' })
  @IsDateString({ strict: true })
  @Matches(DAY)
  creditNoteDate!: string;

  @ApiProperty()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  oldInvoiceNumber!: string;

  @ApiProperty({ example: '30.00' })
  @Matches(MONEY)
  amount!: string;

  @ApiProperty({ enum: ['CASH', 'CARD'] })
  @IsIn(['CASH', 'CARD'])
  tender!: 'CASH' | 'CARD';

  @ApiPropertyOptional({
    description: 'Needed when paid back another way than it was paid.',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  confirmAlreadyPaid?: boolean;
}

export class OldDocumentQueryDto {
  @ApiProperty({ enum: ['payment', 'payout'] })
  @IsIn(['payment', 'payout'])
  kind!: 'payment' | 'payout';

  @ApiProperty({
    description: 'Old invoice number, or credit note number for a payout.',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  number!: string;
}

export class SafeBankDepositDto extends AmountDto {}

export class SafeCountDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  idempotencyKey!: string;

  @ApiProperty({ example: '200.00' })
  @Matches(MONEY)
  counted!: string;

  @ApiPropertyOptional({ description: 'Required when there is a difference.' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  note?: string;
}

export class CashMovementResultDto {
  @ApiProperty({ type: [String] })
  ids!: string[];
}

export class EarlierOldDocumentDto {
  @ApiProperty() number!: number;
  @ApiProperty() registerName!: string;
  @ApiProperty() createdAt!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({ enum: ['CASH', 'CARD'] }) tender!: 'CASH' | 'CARD';
}

export class OldDocumentCheckDto {
  @ApiProperty({ type: EarlierOldDocumentDto, nullable: true })
  earlier!: EarlierOldDocumentDto | null;
}

export class CashBookRegisterDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() testEnvironment!: boolean;
  @ApiProperty() expectedCash!: string;
}

export class CashBookEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty() number!: number;
  @ApiProperty() createdAt!: string;
  @ApiProperty() state!: string;
  @ApiProperty({
    enum: [
      'INVOICE_PAYMENT',
      'OLD_PAYMENT',
      'REFUND',
      'OLD_PAYOUT',
      'ZERO_RECEIPT',
      'TRANSIT',
      'EXPENSE',
      'PRIVATE_DEPOSIT',
      'PRIVATE_WITHDRAWAL',
      'OTHER_INCOME',
      'DIFFERENCE',
    ],
  })
  kind!: string;
  @ApiProperty({
    description: 'A payment whose payment kind can be corrected in one step.',
  })
  methodCorrectable!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    enum: ['BANK', 'SAFE', 'REGISTER'],
  })
  counterparty!: string | null;
  @ApiProperty({ description: 'Signed: negative is money out of the till.' })
  cash!: string;
  @ApiProperty() card!: string;
  @ApiProperty({ type: String, nullable: true }) reference!: string | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty() isCorrection!: boolean;
  @ApiProperty() corrected!: boolean;
  @ApiProperty() correctable!: boolean;
  @ApiProperty() hasReceipt!: boolean;
  @ApiProperty() hasVoucher!: boolean;
}

export class CashSafeEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['FROM_TILL', 'TO_TILL', 'TO_BANK', 'COUNT'] })
  kind!: string;
  @ApiProperty() amount!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true }) userName!: string | null;
  @ApiProperty() createdAt!: string;
}

/** The last id of the page before, for older movements or older safe entries. */
export class CashBookQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(64)
  registerId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  entriesCursor?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('4')
  safeCursor?: string;
}

export class CashBookDto {
  @ApiProperty({ description: 'False: this site has no ACP register.' })
  usesRegister!: boolean;
  @ApiProperty() country!: string;
  @ApiProperty() privateAllowed!: boolean;
  @ApiProperty() smallExpenseLimit!: number;
  @ApiProperty({ type: [CashBookRegisterDto] })
  registers!: CashBookRegisterDto[];
  @ApiProperty({ type: String, nullable: true })
  registerId!: string | null;
  @ApiProperty() safeBalance!: string;
  @ApiProperty({ type: [CashBookEntryDto] })
  entries!: CashBookEntryDto[];
  @ApiProperty({ type: [CashSafeEntryDto] })
  safeEntries!: CashSafeEntryDto[];
  @ApiProperty({ type: String, nullable: true })
  entriesNextCursor!: string | null;
  @ApiProperty({ type: String, nullable: true })
  safeEntriesNextCursor!: string | null;
}
