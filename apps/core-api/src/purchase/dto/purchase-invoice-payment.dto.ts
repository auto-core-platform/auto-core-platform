import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class RecordPurchaseInvoicePaymentDto {
  @ApiPropertyOptional({
    description: 'Payment day (YYYY-MM-DD). Defaults to today.',
    example: '2026-12-06',
  })
  @IsOptional()
  @IsDateString()
  paidAt?: string;

  @ApiPropertyOptional({
    description: 'Money paid. Defaults to the open amount.',
    example: 100,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({ description: 'Skonto deducted.', example: 2 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  discountAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelPurchaseInvoicePaymentDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class CancelPurchaseInvoiceDto {
  @ApiProperty({ description: 'Why the posted bill is reversed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
