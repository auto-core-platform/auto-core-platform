import {
  IsString,
  IsNotEmpty,
  IsUUID,
  MaxLength,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  IsEnum,
  IsIn,
  IsInt,
  IsBoolean,
  Min,
  Max,
} from 'class-validator';
import {
  PurchaseCostType,
  PurchasePriceChoice,
  PurchaseShortageChoice,
  PurchaseTaxCode,
} from '@prisma/client';
import { Type } from 'class-transformer';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';
import {
  PURCHASE_FIELD_TOO_LONG_CONTEXT,
  PURCHASE_INVOICE_LINE_DESCRIPTION_MAX_LENGTH,
  PURCHASE_INVOICE_NUMBER_MAX_LENGTH,
} from './purchase-dto-limits.js';
import { TrimText } from '../../common/validation/trimmed-text.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePurchaseInvoiceLineDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  purchaseOrderItemId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    type: String,
    nullable: true,
    description:
      'AUT-4881: the received car purchase of the same supplier this line bills. The line then has no cost type.',
  })
  @IsUUID()
  @IsOptional()
  vehiclePurchaseId?: string | null;

  @ApiProperty()
  // Blank after trim is rejected in the service with a dedicated error code.
  @TrimText()
  @IsString()
  @MaxLength(
    PURCHASE_INVOICE_LINE_DESCRIPTION_MAX_LENGTH,
    PURCHASE_FIELD_TOO_LONG_CONTEXT,
  )
  description!: string;

  @ApiProperty()
  // Decimal places (max 3) are checked in calculateLineAmounts with PURCHASE_INVOICE_QUANTITY_TOO_MANY_DECIMALS.
  @IsNumber()
  @IsNotEmpty()
  quantity!: number;

  @ApiProperty()
  // Decimal places (max 4) are checked in calculateLineAmounts with PURCHASE_INVOICE_UNIT_PRICE_TOO_MANY_DECIMALS.
  @IsNumber()
  @IsNotEmpty()
  unitPrice!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(100)
  taxRate?: number;

  @ApiPropertyOptional({ enum: PurchaseTaxCode, enumName: 'PurchaseTaxCode' })
  @IsEnum(PurchaseTaxCode)
  @IsOptional()
  taxCode?: PurchaseTaxCode;

  @ApiPropertyOptional({ type: Number, nullable: true, enum: [19, 7] })
  @IsNumber()
  @IsIn([19, 7])
  @IsOptional()
  exportTaxRate?: number | null;

  @ApiPropertyOptional({
    enum: PurchaseCostType,
    enumName: 'PurchaseCostType',
    nullable: true,
    description:
      'Omitted: the supplier default. A line with a purchase order item is always PARTS.',
  })
  @IsEnum(PurchaseCostType)
  @IsOptional()
  costType?: PurchaseCostType | null;

  @ApiPropertyOptional({
    type: 'integer',
    description:
      'AUT-4302: `e_invoice_line_no` of the saved line this one replaces. Ignored on create and when the bill has no such line.',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  eInvoiceLineNo?: number;

  @ApiPropertyOptional({
    description:
      'AUT-4302: the order line of an e-invoice line must still be chosen. Omit to keep; ignored on create.',
  })
  @IsOptional()
  @IsBoolean()
  assignmentOpen?: boolean;
}

export class CreatePurchaseInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  vendorId!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'Legal entity of the bill. Omit to use the active site (AUT-2882).',
  })
  @IsUUID()
  @IsOptional()
  legalEntityId?: string;

  @ApiProperty()
  // Blank after trim is rejected in the service with a dedicated error code.
  @TrimText()
  @IsString()
  @MaxLength(
    PURCHASE_INVOICE_NUMBER_MAX_LENGTH,
    PURCHASE_FIELD_TOO_LONG_CONTEXT,
  )
  vendorInvoiceNumber!: string;

  @ApiProperty()
  @IsCalendarDate('DATE_INVALID')
  @IsNotEmpty()
  invoiceDate!: string;

  @ApiProperty()
  @IsCalendarDate('DATE_INVALID')
  @IsNotEmpty()
  dueDate!: string;

  /** AUT-4613: day the bill is booked (yyyy-MM-dd). */
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description:
      'Posting date, not before the bill date. Omit to keep, null for the default: the bill date, or the first open day when that is locked.',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  postingDate?: string | null;

  /** AUT-1537: last Skonto day (yyyy-MM-dd) and percent, copied from the vendor terms in the form. */
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  skontoDeadline?: string | null;

  @ApiProperty({ required: false, nullable: true, type: Number })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  skontoPercent?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description:
      'Gross total printed on the paper bill. Omit to keep, null to clear.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  documentTotal?: number | null;

  @ApiProperty({ type: [CreatePurchaseInvoiceLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseInvoiceLineDto)
  items!: CreatePurchaseInvoiceLineDto[];
}

export class UpdatePurchaseInvoiceDto extends CreatePurchaseInvoiceDto {
  @ApiPropertyOptional({
    type: 'integer',
    description:
      'AUT-3259: `draft_revision` the change is based on; an older one is rejected with 409.',
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  expectedRevision?: number;
}

export class PurchaseInvoiceDifferenceChoiceDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  purchaseOrderItemId?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description:
      'AUT-4881: instead of the order line, for a car billed above its purchase price.',
  })
  @IsOptional()
  @IsUUID()
  vehiclePurchaseId?: string;

  @ApiPropertyOptional({
    enum: PurchaseShortageChoice,
    enumName: 'PurchaseShortageChoice',
    description: 'Billed but not delivered: the goods follow, or a complaint.',
  })
  @IsOptional()
  @IsEnum(PurchaseShortageChoice)
  shortageChoice?: PurchaseShortageChoice;

  @ApiPropertyOptional({
    enum: PurchasePriceChoice,
    enumName: 'PurchasePriceChoice',
    description: 'Billed above the order price: accept it, or a complaint.',
  })
  @IsOptional()
  @IsEnum(PurchasePriceChoice)
  priceChoice?: PurchasePriceChoice;
}

export class ReturnPurchaseInvoiceDto {
  @ApiProperty({ maxLength: 500 })
  @TrimText()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class PostPurchaseInvoiceDto {
  @ApiPropertyOptional({
    description:
      'Confirms posting although the bill total differs from the document total.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeTotalDifference?: boolean;

  @ApiPropertyOptional({
    description:
      'Adds a rounding line so the total equals the document total (difference up to 0.05).',
  })
  @IsOptional()
  @IsBoolean()
  roundToDocumentTotal?: boolean;

  @ApiPropertyOptional({
    maxLength: 500,
    description:
      'AUT-4302: why a bill is posted although its total differs from its e-invoice.',
  })
  @IsOptional()
  @TrimText()
  @IsString()
  @MaxLength(500)
  totalDifferenceReason?: string;

  @ApiPropertyOptional({ type: () => [PurchaseInvoiceDifferenceChoiceDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PurchaseInvoiceDifferenceChoiceDto)
  differences?: PurchaseInvoiceDifferenceChoiceDto[];
}

export class AssignPurchaseInvoiceLegalEntityDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  legalEntityId!: string;
}
