import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class RecordPurchaseInvoicePaymentDto {
  @ApiPropertyOptional({
    description: 'Payment day (YYYY-MM-DD). Defaults to today.',
    example: '2026-12-06',
  })
  @IsOptional()
  @IsString()
  paidAt?: string;

  @ApiPropertyOptional({
    description:
      'Money paid. Required (greater than 0) for a bill with a total above 0.',
    example: 100,
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  amount?: number;

  @ApiPropertyOptional({ description: 'Skonto deducted.', example: 2 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  discountAmount?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelPurchaseInvoicePaymentDto {
  @ApiProperty({
    required: true,
    description: 'Blank values are rejected with a specific error code.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class CancelPurchaseInvoiceDto {
  @ApiProperty({ description: 'Why the posted bill is reversed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
