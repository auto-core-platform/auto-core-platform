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

  @ApiProperty({ type: [CreatePurchaseInvoiceLineDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreatePurchaseInvoiceLineDto)
  items!: CreatePurchaseInvoiceLineDto[];
}
