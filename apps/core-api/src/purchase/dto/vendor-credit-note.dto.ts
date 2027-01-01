import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PurchaseCostType, PurchaseTaxCode } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import { VENDOR_CREDIT_NOTE_MAX_AMOUNT } from '../vendor-credit-note.helpers.js';

/** Multipart fields of a new supplier credit note; the document is the `file` part. */
export class CreateVendorCreditNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  vendorId!: string;

  @ApiPropertyOptional({ description: 'Bill the credit note belongs to.' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  purchaseInvoiceId?: string;

  @ApiProperty({ description: 'Number printed by the supplier.' })
  @IsString()
  @MaxLength(100)
  creditNumber!: string;

  @ApiProperty({ example: '2026-12-19' })
  @IsString()
  @MaxLength(10)
  creditDate!: string;

  @ApiPropertyOptional({
    example: '2027-01-02',
    description:
      'Posting date, not before the credit date. Omit for the default: the credit date, or the first open day when that is locked.',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  postingDate?: string;

  @ApiProperty({ description: 'Gross amount, positive.' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(VENDOR_CREDIT_NOTE_MAX_AMOUNT)
  amount!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(100)
  taxRate!: number;

  @ApiPropertyOptional({ enum: PurchaseTaxCode })
  @IsOptional()
  @IsEnum(PurchaseTaxCode)
  taxCode?: PurchaseTaxCode;

  @ApiPropertyOptional({
    enum: [19, 7],
    description: 'DATEV rate of intra-community and reverse-charge notes.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsIn([19, 7])
  exportTaxRate?: number;

  @ApiPropertyOptional({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    description:
      'AUT-4885 cost type that decides the expense account. Empty = default account. Omit to take it from the bill.',
  })
  @IsOptional()
  // A multipart field cannot carry null.
  @Transform(({ value }: { value: unknown }) => (value === '' ? null : value))
  @IsEnum(PurchaseCostType)
  costType?: PurchaseCostType | null;
}

export class VendorCreditCostTypeProposalQueryDto {
  @ApiProperty({ description: 'Bill the credit note belongs to.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  purchaseInvoiceId!: string;

  @ApiProperty({ enum: PurchaseTaxCode })
  @IsEnum(PurchaseTaxCode)
  taxCode!: PurchaseTaxCode;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(100)
  taxRate!: number;

  @ApiPropertyOptional({ enum: [19, 7] })
  @IsOptional()
  @Type(() => Number)
  @IsIn([19, 7])
  exportTaxRate?: number;
}

export class VendorCreditCostTypeProposalDto {
  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    description: 'Cost type with the largest amount; null = default account',
  })
  cost_type!: PurchaseCostType | null;

  @ApiProperty({
    description: 'The bill has more than one cost type at this VAT rate.',
  })
  several!: boolean;
}

export class SetVendorCreditCostTypeDto {
  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    description: 'null = default expense account',
  })
  @ValidateIf((dto: SetVendorCreditCostTypeDto) => dto.costType !== null)
  @IsEnum(PurchaseCostType)
  costType!: PurchaseCostType | null;
}

export class OffsetVendorCreditNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  purchaseInvoiceId!: string;

  @ApiProperty({ description: 'Amount of the credit to set against the bill.' })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(VENDOR_CREDIT_NOTE_MAX_AMOUNT)
  amount!: number;
}

export class VendorCreditNoteResponseDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  vendor_id!: string;

  @ApiProperty()
  vendor_name!: string;

  @ApiProperty()
  credit_number!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  credit_date!: Date;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'AUT-4613 posting date; null = the credit date.',
  })
  posting_date!: Date | null;

  @ApiProperty({ description: 'Decimal string' })
  total_amount!: string;

  @ApiProperty({ description: 'Decimal string, not yet offset' })
  remaining_amount!: string;

  @ApiProperty({ description: 'Decimal string' })
  tax_rate!: string;

  @ApiProperty({ enum: PurchaseTaxCode })
  tax_code!: PurchaseTaxCode;

  @ApiProperty({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    description:
      'AUT-4885 cost type the next export books it with; null = default account',
  })
  cost_type!: PurchaseCostType | null;

  @ApiProperty({ type: String, nullable: true })
  purchase_invoice_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  purchase_invoice_number!: string | null;

  @ApiProperty()
  document_filename!: string;
}

export class VendorCreditNotePageMetaDto {
  @ApiProperty()
  page!: number;

  @ApiProperty()
  pageSize!: number;

  @ApiProperty()
  totalCount!: number;

  @ApiProperty()
  pageCount!: number;

  @ApiProperty()
  hasMore!: boolean;
}

export class VendorCreditNoteListResponseDto {
  @ApiProperty({ type: [VendorCreditNoteResponseDto] })
  data!: VendorCreditNoteResponseDto[];

  @ApiProperty({ type: VendorCreditNotePageMetaDto })
  meta!: VendorCreditNotePageMetaDto;

  @ApiProperty({
    description:
      'Decimal string: open credit of all matching notes, not only of this page',
  })
  open_total!: string;
}

export class ExpectedSupplierCreditDto {
  @ApiProperty()
  purchase_invoice_id!: string;

  @ApiProperty()
  purchase_invoice_number!: string;

  @ApiProperty()
  vendor_id!: string;

  @ApiProperty()
  vendor_name!: string;

  @ApiProperty({ type: String, example: '48.00' })
  open_amount!: string;
}

export class ExpectedSupplierCreditListDto {
  @ApiProperty({ type: [ExpectedSupplierCreditDto] })
  data!: ExpectedSupplierCreditDto[];
}
