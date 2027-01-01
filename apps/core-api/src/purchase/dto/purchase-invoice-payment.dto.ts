import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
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

  @ApiPropertyOptional({
    description:
      'AUT-4911: confirms a payment on a bill marked "do not pay"; `note` is then required.',
  })
  @IsOptional()
  @IsBoolean()
  confirmHold?: boolean;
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

  @ApiPropertyOptional({
    description:
      'Day of the cancellation (YYYY-MM-DD), checked against the lock date. Defaults to today.',
    example: '2026-12-10',
  })
  @IsOptional()
  @IsString()
  @MaxLength(35)
  cancelledOn?: string;
}

export class CancelPurchaseInvoiceDto {
  @ApiProperty({ description: 'Why the posted bill is reversed.' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}

export class CounterEntryPurchaseInvoiceDto {
  @ApiProperty({
    description: 'Booking date in an open fiscal period (YYYY-MM-DD).',
    example: '2026-12-01',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(10)
  invoiceDate!: string;

  @ApiProperty({
    description: 'Why the counter-entry is created.',
    example: 'Zahlendreher im gesperrten Monat',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
