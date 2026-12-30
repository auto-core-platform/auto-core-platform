import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  IsCalendarDate,
  IsNotBeforeDate,
} from '../../common/validation/calendar-date.js';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';
import {
  RECEIVABLE_BUCKETS,
  type ReceivableBucket,
} from './receivables-bucket.js';
import {
  RECEIVABLE_FLAG_KINDS,
  type ReceivableFlagKind,
} from './receivables-flag.js';
import { MAX_DUNNING_LEVEL } from '../dunning/dunning.constants.js';
import { ReceivableContactDto } from './receivable-contact.dto.js';

const AMOUNT = /^\d{1,10}(\.\d{1,2})?$/;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' || value === true
    ? true
    : value === 'false' || value === false
      ? false
      : value;

export class ReceivablesFilterQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  legalEntityId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  siteId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({
    enum: RECEIVABLE_BUCKETS,
    enumName: 'ReceivableBucket',
  })
  @IsOptional()
  @IsIn(RECEIVABLE_BUCKETS)
  bucket?: ReceivableBucket;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  overdueOnly?: boolean;

  @ApiPropertyOptional({
    description: 'Only invoices with customer credit (Guthaben).',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  creditOnly?: boolean;

  @ApiPropertyOptional({
    example: '100.00',
    description: 'Outstanding amount at least.',
  })
  @IsOptional()
  @IsString()
  @Matches(AMOUNT)
  minOutstanding?: string;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  dueFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  @IsNotBeforeDate('dueFrom')
  dueTo?: string;

  @ApiPropertyOptional({ enum: ['PRIVATE', 'COMPANY'] })
  @IsOptional()
  @IsIn(['PRIVATE', 'COMPANY'])
  customerType?: 'PRIVATE' | 'COMPANY';

  @ApiPropertyOptional({
    maxLength: 200,
    example: '1.889,28',
    description: 'Invoice number, customer name or exact outstanding amount.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  search?: string;

  @ApiPropertyOptional({
    enum: RECEIVABLE_FLAG_KINDS,
    enumName: 'ReceivableFlagKind',
    description: 'Only items marked as disputed or as instalments.',
  })
  @IsOptional()
  @IsIn(RECEIVABLE_FLAG_KINDS)
  flag?: ReceivableFlagKind;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_DUNNING_LEVEL,
    description: 'Dunning level; ignored while dunning is off.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_DUNNING_LEVEL)
  dunningLevel?: number;

  @ApiPropertyOptional({
    description: 'Only blocked invoices; ignored while dunning is off.',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  dunningBlocked?: boolean;

  @ApiPropertyOptional({
    description:
      'Only customers whose latest contact has a resubmission day of today or earlier.',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  followUpDue?: boolean;
}

class ReceivablesPagedQueryDto extends ReceivablesFilterQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: 100, default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}

export class ListReceivablesQueryDto extends ReceivablesPagedQueryDto {
  @ApiPropertyOptional({
    enum: [
      'dueDate',
      'daysOverdue',
      'outstanding',
      'invoiceNumber',
      'customer',
    ],
    default: 'dueDate',
  })
  @IsOptional()
  @IsString()
  sortField?: string;
}

export class ListReceivableCustomersQueryDto extends ReceivablesPagedQueryDto {}

export class ReceivableFlagDto {
  @ApiProperty({
    enum: RECEIVABLE_FLAG_KINDS,
    enumName: 'ReceivableFlagKind',
  })
  kind!: ReceivableFlagKind;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-31' })
  until!: string | null;
}

export class ReceivableRowDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, nullable: true }) invoiceNumber!: string | null;
  @ApiProperty({ enum: ['ISSUED', 'FINALIZED', 'PAID'] }) status!: string;
  @ApiProperty({ example: '2026-11-02' }) invoiceDate!: string;
  @ApiProperty({ example: '2026-12-02' }) dueDate!: string;
  @ApiProperty({ format: 'uuid' }) customerId!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty({ enum: ['PRIVATE', 'COMPANY'] }) customerType!: string;
  @ApiProperty({ type: String, nullable: true }) legalEntityId!: string | null;
  @ApiProperty({ type: String, nullable: true }) legalEntityName!:
    string | null;
  @ApiProperty({ type: String, nullable: true }) siteId!: string | null;
  @ApiProperty({ type: String, nullable: true }) siteName!: string | null;
  @ApiProperty({ example: 'EUR' }) currency!: string;
  @ApiProperty({ example: '1000.00' }) gross!: string;
  @ApiProperty({ example: '0.00' }) credited!: string;
  @ApiProperty({ example: '300.00' }) paid!: string;
  @ApiProperty({ example: '700.00' }) outstanding!: string;
  @ApiProperty({ minimum: 0 }) daysOverdue!: number;
  @ApiProperty({ enum: RECEIVABLE_BUCKETS, enumName: 'ReceivableBucket' })
  bucket!: ReceivableBucket;
  @ApiProperty({ type: String, nullable: true, example: '2026-11-20' })
  lastPaymentDate!: string | null;
  @ApiProperty({ description: 'A payment is pending or unknown.' })
  paymentUnderReview!: boolean;
  @ApiProperty({ description: 'Paid and credited exceed the gross amount.' })
  overpayment!: boolean;
  @ApiProperty({
    example: '82.00',
    description:
      'Customer credit of this invoice (paid beyond gross minus credit notes); 0.00 when none. Such a row is not an open item.',
  })
  customerCredit!: string;
  @ApiProperty({
    description:
      'A cancelled order: this customer credit still has to be paid back.',
  })
  payoutOpen!: boolean;
  @ApiPropertyOptional({
    type: () => ReceivableFlagDto,
    description: 'Active mark of the item; absent without one.',
  })
  flag?: ReceivableFlagDto;
  @ApiPropertyOptional({
    description:
      'Level of the last sent notice (0 = none); only while dunning is on.',
  })
  dunningLevel?: number;
  @ApiPropertyOptional({
    description:
      'Invoice or customer block is active; only while dunning is on.',
  })
  dunningBlocked?: boolean;
}

class ReceivablesListMetaDto extends ListCursorPageMetaDto {
  @ApiProperty({ description: 'Exact number of rows matching the filters.' })
  totalCount!: number;
}

export class ListReceivablesResponseDto {
  @ApiProperty({ type: [ReceivableRowDto] }) data!: ReceivableRowDto[];
  @ApiProperty({ type: ReceivablesListMetaDto }) meta!: ReceivablesListMetaDto;
}

class ReceivableBucketAmountsDto {
  @ApiProperty({ example: '0.00' }) notDue!: string;
  @ApiProperty({ example: '0.00' }) days1To30!: string;
  @ApiProperty({ example: '0.00' }) days31To60!: string;
  @ApiProperty({ example: '0.00' }) days61To90!: string;
  @ApiProperty({ example: '0.00' }) days91Plus!: string;
}

export class ReceivableCustomerRowDto {
  @ApiProperty({ format: 'uuid' }) customerId!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty({ enum: ['PRIVATE', 'COMPANY'] }) customerType!: string;
  @ApiProperty({ example: '700.00' }) openTotal!: string;
  @ApiProperty({ example: '700.00' }) overdueTotal!: string;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-02' })
  oldestDueDate!: string | null;
  @ApiProperty() invoiceCount!: number;
  @ApiProperty({ description: 'Invoices in other currencies, not summed.' })
  nonEurInvoiceCount!: number;
  @ApiProperty({ type: ReceivableBucketAmountsDto })
  buckets!: ReceivableBucketAmountsDto;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ type: ReceivableContactDto, nullable: true })
  lastContact!: ReceivableContactDto | null;
}

export class ListReceivableCustomersResponseDto {
  @ApiProperty({ type: [ReceivableCustomerRowDto] })
  data!: ReceivableCustomerRowDto[];
  @ApiProperty({ type: ListCursorPageMetaDto }) meta!: ListCursorPageMetaDto;
}

class ReceivableSummaryBucketDto {
  @ApiProperty({ enum: RECEIVABLE_BUCKETS, enumName: 'ReceivableBucket' })
  bucket!: ReceivableBucket;
  @ApiProperty() invoiceCount!: number;
  @ApiProperty({ example: '0.00' }) outstanding!: string;
}

export class ReceivablesSummaryDto {
  @ApiProperty({ example: '2026-12-05', description: 'Vienna calendar day.' })
  referenceDate!: string;
  @ApiProperty({ example: '0.00' }) totalOutstanding!: string;
  @ApiProperty({ example: '0.00' }) totalOverdue!: string;
  @ApiProperty({
    example: '0.00',
    description: 'Disputed share of the total outstanding amount.',
  })
  totalDisputed!: string;
  @ApiProperty({
    description: 'Open invoices only; credit rows are not counted.',
  })
  invoiceCount!: number;
  @ApiProperty({ description: 'Invoices in other currencies, not summed.' })
  nonEurInvoiceCount!: number;
  @ApiProperty({
    example: '82.00',
    description: 'Sum of the customer credit of the matching EUR invoices.',
  })
  totalCustomerCredit!: string;
  @ApiProperty({ description: 'Matching EUR invoices with customer credit.' })
  creditInvoiceCount!: number;
  @ApiProperty({ type: [ReceivableSummaryBucketDto] })
  buckets!: ReceivableSummaryBucketDto[];
  @ApiPropertyOptional({
    example: '161.40',
    description:
      'Open customer credit (paid beyond gross minus finalized credit notes). Only with a customerId filter, limited to the caller sites.',
  })
  customerCredit?: string;
}
