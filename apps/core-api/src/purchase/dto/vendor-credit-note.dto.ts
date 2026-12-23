import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PurchaseTaxCode } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

/** Multipart fields of a new supplier credit note; the document is the `file` part. */
export class CreateVendorCreditNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  vendorId!: string;

  @ApiPropertyOptional({ description: 'Bill the credit note belongs to.' })
  @IsOptional()
  @IsString()
  purchaseInvoiceId?: string;

  @ApiProperty({ description: 'Number printed by the supplier.' })
  @IsString()
  @MaxLength(100)
  creditNumber!: string;

  @ApiProperty({ example: '2026-12-19' })
  @IsString()
  creditDate!: string;

  @ApiProperty({ description: 'Gross amount, positive.' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  amount!: number;

  @ApiProperty()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  taxRate!: number;

  @ApiPropertyOptional({ enum: PurchaseTaxCode })
  @IsOptional()
  @IsEnum(PurchaseTaxCode)
  taxCode?: PurchaseTaxCode;
}

export class OffsetVendorCreditNoteDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  purchaseInvoiceId!: string;

  @ApiProperty({ description: 'Amount of the credit to set against the bill.' })
  @IsNumber({ maxDecimalPlaces: 2 })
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

  @ApiProperty({ description: 'Decimal string' })
  total_amount!: string;

  @ApiProperty({ description: 'Decimal string, not yet offset' })
  remaining_amount!: string;

  @ApiProperty({ description: 'Decimal string' })
  tax_rate!: string;

  @ApiProperty({ enum: PurchaseTaxCode })
  tax_code!: PurchaseTaxCode;

  @ApiProperty({ type: String, nullable: true })
  purchase_invoice_id!: string | null;

  @ApiProperty({ type: String, nullable: true })
  purchase_invoice_number!: string | null;

  @ApiProperty()
  document_filename!: string;
}
