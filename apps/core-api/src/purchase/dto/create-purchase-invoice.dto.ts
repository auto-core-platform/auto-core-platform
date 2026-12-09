import {
  IsString,
  IsNotEmpty,
  IsUUID,
  IsDateString,
  IsArray,
  ValidateNested,
  IsNumber,
  IsOptional,
  Min,
  Max,
} from 'class-validator';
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
  @IsNumber()
  @IsNotEmpty()
  quantity!: number;

  @ApiProperty()
  @IsNumber()
  @IsNotEmpty()
  unitPrice!: number;

  @ApiPropertyOptional()
  @IsNumber()
  @IsOptional()
  @Min(0)
  @Max(100)
  taxRate?: number;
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

  @ApiProperty({ type: [CreatePurchaseInvoiceLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseInvoiceLineDto)
  items!: CreatePurchaseInvoiceLineDto[];
}
