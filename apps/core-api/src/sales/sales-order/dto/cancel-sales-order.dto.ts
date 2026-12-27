import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  DOWN_PAYMENT_RESOLUTIONS,
  type DownPaymentResolution,
} from '../../../credit-notes/down-payment-cancellation.service.js';

export const SALES_ORDER_CANCEL_REASON_MAX = 500;

export class CancelSalesOrderDto {
  @ApiProperty({
    description: 'Why the order is cancelled (mandatory).',
    maxLength: SALES_ORDER_CANCEL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(SALES_ORDER_CANCEL_REASON_MAX)
  reason!: string;

  /** Required while a down payment invoice of the order holds money (AUT-4689). */
  @ApiPropertyOptional({ enum: DOWN_PAYMENT_RESOLUTIONS })
  @IsOptional()
  @IsIn(DOWN_PAYMENT_RESOLUTIONS)
  down_payment_resolution?: DownPaymentResolution;
}
