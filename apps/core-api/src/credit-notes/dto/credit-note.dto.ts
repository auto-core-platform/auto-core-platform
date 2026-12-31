import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CreditNoteStatus } from '@prisma/client';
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
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CreditNoteRequestResponseDto } from './credit-note-request-response.dto.js';
import { CREDIT_DISTRIBUTION_UNITS } from '../credit-note-distribution.js';
import type { CreditDistributionUnit } from '../credit-note-distribution.js';
import { ListCursorPageMetaDto } from '../../common/dto/list-cursor-response.dto.js';

export class CreditNotePartialLineDto {
  @ApiProperty()
  @IsUUID()
  originalItemId!: string;

  @ApiPropertyOptional({
    example: '1.000',
    description: 'Quantity to credit. Send either quantity or netAmount.',
  })
  @IsOptional()
  @IsString()
  quantity?: string;

  @ApiPropertyOptional({
    example: '200.00',
    description:
      'Net amount to credit (price reduction), VAT follows the line rate. Send either quantity or netAmount.',
  })
  @IsOptional()
  @IsString()
  netAmount?: string;
}

export class CreateCreditNoteDto {
  @ApiProperty({ example: '2026-09-21' })
  @IsDateString()
  date!: string;

  @ApiProperty({ minLength: 1, maxLength: 1000 })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason!: string;

  @ApiProperty({ enum: ['FULL', 'PARTIAL'] })
  @IsIn(['FULL', 'PARTIAL'] as const)
  mode!: 'FULL' | 'PARTIAL';

  @ApiPropertyOptional({
    description:
      'Required for a collective invoice, never true for another one (AUT-4541). True: the invoice was wrong and the goods stay with the customer, which needs mode FULL and makes the deliveries billable again. False: goods came back or a price reduction.',
  })
  @IsOptional()
  @IsBoolean()
  billingError?: boolean;

  @ApiPropertyOptional({ type: [CreditNotePartialLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((line: CreditNotePartialLineDto) => line.originalItemId)
  @ValidateNested({ each: true })
  @Type(() => CreditNotePartialLineDto)
  lines?: CreditNotePartialLineDto[];
}

export class DistributeCreditDiscountDto {
  @ApiProperty({ enum: CREDIT_DISTRIBUTION_UNITS })
  @IsIn(CREDIT_DISTRIBUTION_UNITS)
  unit!: CreditDistributionUnit;

  @ApiProperty({
    example: '100.00',
    description: 'Total discount in euros (gross or net) or in percent.',
  })
  @IsString()
  @MaxLength(20)
  value!: string;

  @ApiPropertyOptional({
    type: [CreditNotePartialLineDto],
    description:
      'Lines credited by quantity in the same note; the discount skips them.',
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique((line: CreditNotePartialLineDto) => line.originalItemId)
  @ValidateNested({ each: true })
  @Type(() => CreditNotePartialLineDto)
  quantityLines?: CreditNotePartialLineDto[];
}

export class CreditDiscountShareDto {
  @ApiProperty()
  originalItemId!: string;

  @ApiProperty({ example: '83.33' })
  netAmount!: string;
}

export class CreditDiscountDistributionResponseDto {
  @ApiProperty({ type: [CreditDiscountShareDto] })
  lines!: CreditDiscountShareDto[];

  @ApiProperty({ description: 'Net the discount adds to the credit note.' })
  discountNet!: string;

  @ApiProperty({ description: 'Gross the discount adds to the credit note.' })
  discountGross!: string;

  @ApiProperty({ description: 'Remaining net the discount was spread over.' })
  eligibleNet!: string;

  @ApiProperty({
    description: 'Gross of the whole note, quantity lines included.',
  })
  totalGross!: string;
}

export class UpdateCreditNoteDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiPropertyOptional({ example: '2026-09-21' })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ type: [CreditNotePartialLineDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((line: CreditNotePartialLineDto) => line.originalItemId)
  @ValidateNested({ each: true })
  @Type(() => CreditNotePartialLineDto)
  lines?: CreditNotePartialLineDto[];
}

export class FinalizeCreditNoteDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;
}

export class VoidCreditNoteDto {
  @ApiProperty()
  @IsInt()
  @Min(1)
  expectedVersion!: number;
}

export class CreditNoteRemainingLineDto {
  @ApiProperty()
  originalItemId!: string;

  @ApiProperty({
    description: 'Original line quantity from the invoice snapshot.',
  })
  originalQuantity!: string;

  @ApiProperty({ description: 'Original line net (incl. discount shares).' })
  originalNet!: string;

  @ApiProperty({ description: 'Original line VAT from the invoice snapshot.' })
  originalTax!: string;

  @ApiProperty()
  remainingQuantity!: string;

  @ApiProperty()
  remainingNet!: string;

  @ApiProperty()
  remainingTax!: string;

  @ApiProperty()
  remainingGross!: string;
}

export class CreditNoteItemResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  originalInvoiceItemId!: string;

  @ApiProperty()
  quantity!: string;

  @ApiProperty({ type: Object, nullable: true })
  snapshot!: Record<string, unknown> | null;
}

export class CreditNoteDeliveryRecipientDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class CreditNoteDeliveryInvoiceDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  invoiceNumber!: string;
}

/** AUT-4541: a delivery that a credit note for a billing error made billable again. */
export class CreditNoteReleasedDeliveryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  deliveryNumber!: string;

  @ApiProperty({ example: '2026-12-03' })
  deliveryDate!: string;

  @ApiProperty()
  salesOrderId!: string;

  @ApiProperty()
  orderNumber!: string;

  @ApiProperty({ example: '50.00' })
  openNet!: string;

  @ApiProperty({ type: () => CreditNoteDeliveryRecipientDto })
  recipient!: CreditNoteDeliveryRecipientDto;

  @ApiProperty({ description: 'Not billed again yet.' })
  billable!: boolean;

  @ApiProperty({
    type: () => CreditNoteDeliveryInvoiceDto,
    nullable: true,
    description: 'The invoice that bills the delivery now.',
  })
  invoice!: CreditNoteDeliveryInvoiceDto | null;
}

export class CreditNoteResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ required: false, description: 'Only on the detail read.' })
  hasEInvoice?: boolean;

  @ApiProperty({
    required: false,
    description:
      'The invoice was wrong and the goods stay with the customer (AUT-4541).',
  })
  billingError?: boolean;

  @ApiProperty({
    type: () => [CreditNoteReleasedDeliveryDto],
    required: false,
    description: 'Only on the detail read, only for a billing error.',
  })
  releasedDeliveries?: CreditNoteReleasedDeliveryDto[];

  @ApiProperty()
  originalInvoiceId!: string;

  @ApiProperty({ enum: CreditNoteStatus, enumName: 'CreditNoteStatus' })
  status!: CreditNoteStatus;

  @ApiProperty({ type: String, nullable: true })
  creditNumber!: string | null;

  @ApiProperty()
  date!: string;

  @ApiProperty()
  reason!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty()
  totalNet!: string;

  @ApiProperty()
  totalTax!: string;

  @ApiProperty()
  totalGross!: string;

  @ApiProperty({ type: [CreditNoteItemResponseDto] })
  items!: CreditNoteItemResponseDto[];

  @ApiProperty({ type: [CreditNoteRemainingLineDto] })
  remainingLines!: CreditNoteRemainingLineDto[];

  @ApiProperty({ type: String, nullable: true, required: false })
  pdfGeneratedAt?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  pdfGenerationError?: string | null;

  /** AUT-2954: number of the "Storno der Gutschrift"; set when status is REVERSED. */
  @ApiProperty({ type: String, nullable: true, required: false })
  reversalNumber?: string | null;

  @ApiProperty({ type: String, nullable: true, required: false })
  reversalDate?: string | null;

  /** List responses only: customer of the original invoice. */
  @ApiProperty({ type: String, nullable: true, required: false })
  customerName?: string | null;

  /** List responses only: number of the original invoice. */
  @ApiProperty({ type: String, nullable: true, required: false })
  originalInvoiceNumber?: string | null;
}

export class CreditNoteListQueryDto {
  /** Parsed by `parsePositiveListInt` so a bad value answers 400 INVALID_PAGINATION. */
  @ApiPropertyOptional({ type: Number, default: 1 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  page?: string;

  @ApiPropertyOptional({ type: Number, default: 50, maximum: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(10)
  limit?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  originalInvoiceId?: string;

  @ApiPropertyOptional({ enum: CreditNoteStatus })
  @IsOptional()
  @IsEnum(CreditNoteStatus)
  status?: CreditNoteStatus;

  @ApiPropertyOptional({
    enum: ['offset', 'cursor'],
    description:
      'Use `cursor` for ADR-0035 keyset paging (needs the Scope Context header). Omit keeps page/limit.',
  })
  @IsOptional()
  @IsIn(['offset', 'cursor'])
  pagination?: 'offset' | 'cursor';

  @ApiPropertyOptional({
    description:
      'Opaque cursor from meta.nextCursor of the previous cursor page',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({
    description: 'Cursor mode only: `createdAt` (default) or `date`.',
    enum: ['createdAt', 'date'],
  })
  @IsOptional()
  @IsString()
  sortField?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'] })
  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDirection?: 'asc' | 'desc';
}

export class CreditNoteCappedCountQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  originalInvoiceId?: string;

  @ApiPropertyOptional({ enum: CreditNoteStatus })
  @IsOptional()
  @IsEnum(CreditNoteStatus)
  status?: CreditNoteStatus;
}

export class CreditNoteCursorPageResponseDto {
  @ApiProperty({ type: () => [CreditNoteResponseDto] })
  data!: CreditNoteResponseDto[];

  @ApiProperty({ type: () => ListCursorPageMetaDto })
  meta!: ListCursorPageMetaDto;
}

export class InvoiceCreditContextResponseDto {
  @ApiProperty({ type: [CreditNoteResponseDto] })
  creditNotes!: CreditNoteResponseDto[];

  @ApiProperty({ type: [CreditNoteRemainingLineDto] })
  remainingLines!: CreditNoteRemainingLineDto[];

  @ApiProperty({ enum: ['NONE', 'PARTIALLY_CREDITED', 'FULLY_CREDITED'] })
  coverageStatus!: 'NONE' | 'PARTIALLY_CREDITED' | 'FULLY_CREDITED';

  /** AUT-2952: all credit note requests of the invoice, newest first. */
  @ApiProperty({ type: () => [CreditNoteRequestResponseDto] })
  requests!: CreditNoteRequestResponseDto[];
}

export class CreditNoteStockReturnLineDto {
  @ApiProperty({ format: 'uuid', description: 'Catalog (stock) item' })
  itemId!: string;

  @ApiProperty({ type: String })
  creditedQuantity!: string;

  @ApiProperty({ type: String })
  bookedQuantity!: string;

  @ApiProperty({ type: String })
  remainingQuantity!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  lastBookedAt!: string | null;
}

export class CreditNoteStockReturnsResponseDto {
  @ApiProperty({ type: String, nullable: true })
  creditNumber!: string | null;

  @ApiProperty({ type: [CreditNoteStockReturnLineDto] })
  lines!: CreditNoteStockReturnLineDto[];
}
