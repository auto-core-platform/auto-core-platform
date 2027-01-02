import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PurchaseInvoiceHoldReason } from '@prisma/client';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
} from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export class SetPurchaseInvoiceHoldDto {
  @ApiProperty({
    enum: PurchaseInvoiceHoldReason,
    enumName: 'PurchaseInvoiceHoldReason',
  })
  @IsEnum(PurchaseInvoiceHoldReason)
  reason!: PurchaseInvoiceHoldReason;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 500,
    description: 'Required for the reason OTHER.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 200,
    description: 'Held part of the open amount. Omitted: the whole bill.',
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Max(99_999_999.99)
  amount?: number | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2027-01-31',
    description: 'Last day the mark holds (YYYY-MM-DD).',
  })
  @IsOptional()
  @IsCalendarDate('DATE_INVALID')
  until?: string | null;
}

export class ReleasePurchaseInvoiceHoldDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

/** The active "do not pay" mark of a bill (AUT-4911). */
export class PurchaseInvoiceHoldDto {
  @ApiProperty({
    enum: PurchaseInvoiceHoldReason,
    enumName: 'PurchaseInvoiceHoldReason',
  })
  reason!: PurchaseInvoiceHoldReason;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Last day the mark holds (YYYY-MM-DD).',
  })
  until!: string | null;

  @ApiProperty({ example: '200.00' })
  held_amount!: string;

  @ApiProperty({
    example: '800.00',
    description: 'Open amount less the held part.',
  })
  payable_amount!: string;
}
