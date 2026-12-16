import {
  IsString,
  IsNotEmpty,
  IsUUID,
  IsDateString,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  IsEnum,
  IsBoolean,
  Min,
  Max,
} from 'class-validator';
import { PurchaseTaxCode } from '@prisma/client';
import { Type } from 'class-transformer';
import { TrimText } from '../../common/validation/trimmed-text.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreatePurchaseInvoiceLineDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsUUID()
  @IsOptional()
  purchaseOrderItemId?: string;

  @ApiProperty()
  // Blank after trim is rejected in the service with a dedicated error code.
  @TrimText()
  @IsString()
  description!: string;

  @ApiProperty()
  // Decimal places (max 3) are checked in calculateLineAmounts with PURCHASE_INVOICE_QUANTITY_TOO_MANY_DECIMALS.
  @IsNumber()
  @IsNotEmpty()
  quantity!: number;

  @ApiProperty()
  // Decimal places (max 2) are checked in calculateLineAmounts with PURCHASE_INVOICE_UNIT_PRICE_TOO_MANY_DECIMALS.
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
}

export class CreatePurchaseInvoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  @IsNotEmpty()
  vendorId!: string;

  @ApiProperty()
  // Blank after trim is rejected in the service with a dedicated error code.
  @TrimText()
  @IsString()
  vendorInvoiceNumber!: string;

  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  invoiceDate!: string;

  @ApiProperty()
  @IsDateString()
  @IsNotEmpty()
  dueDate!: string;

  /** AUT-1537: last Skonto day (yyyy-MM-dd) and percent, copied from the vendor terms in the form. */
  @ApiProperty({ required: false, nullable: true, type: String })
  @IsOptional()
  @IsDateString()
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

export class PostPurchaseInvoiceDto {
  @ApiPropertyOptional({
    description:
      'Confirms posting although the bill total differs from the document total.',
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeTotalDifference?: boolean;
}
