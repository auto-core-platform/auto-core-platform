import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsCalendarDate } from '../../common/validation/calendar-date.js';

export const PURCHASE_RECEIPT_REVERSAL_REASON_MAX = 500;

export class ReversePurchaseReceiptDto {
  @ApiProperty({
    description:
      'Why the goods receipt is taken back (mandatory). Shown in the order history with the user.',
    maxLength: PURCHASE_RECEIPT_REVERSAL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(PURCHASE_RECEIPT_REVERSAL_REASON_MAX)
  reason!: string;
}

export class CorrectPurchaseReceiptDto {
  @ApiPropertyOptional({ maxLength: 100, description: 'Empty clears it.' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  deliveryNoteNumber?: string;

  @ApiPropertyOptional({ example: '2026-12-09', description: 'YYYY-MM-DD.' })
  @IsCalendarDate('DATE_INVALID')
  @IsOptional()
  receivedOn?: string;

  @ApiPropertyOptional({ maxLength: 500, description: 'Empty clears it.' })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  note?: string;
}
