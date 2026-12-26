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
  DEPOSIT_RESOLUTIONS,
  PAY_BACK_METHODS,
  type PayBackMethod,
  type DepositResolution,
} from '../vehicle-deposit.js';
import {
  INTERNAL_ORDER_RESOLUTIONS,
  type InternalOrderResolution,
} from '../lines/vehicle-sale-internal-order.js';
import {
  DOWN_PAYMENT_RESOLUTIONS,
  type DownPaymentResolution,
} from '../../credit-notes/down-payment-cancellation.service.js';

const VEHICLE_SALE_CANCEL_REASON_MAX = 500;

export class CancelVehicleSaleDto {
  @ApiProperty({
    description: 'Why the sale draft is cancelled (mandatory).',
    maxLength: VEHICLE_SALE_CANCEL_REASON_MAX,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(VEHICLE_SALE_CANCEL_REASON_MAX)
  reason!: string;

  /** Required while the buyer's reservation holds a deposit (AUT-4444). */
  @ApiPropertyOptional({ enum: DEPOSIT_RESOLUTIONS })
  @IsOptional()
  @IsIn(DEPOSIT_RESOLUTIONS)
  reservation_deposit_resolution?: DepositResolution;

  /** AUT-4688: required when the resolution is PAID_BACK. */
  @ApiPropertyOptional({ enum: PAY_BACK_METHODS })
  @IsOptional()
  @IsIn(PAY_BACK_METHODS)
  reservation_deposit_payback_method?: PayBackMethod;

  /** Required while the sale's positions are on an open internal order. */
  @ApiPropertyOptional({ enum: INTERNAL_ORDER_RESOLUTIONS })
  @IsOptional()
  @IsIn(INTERNAL_ORDER_RESOLUTIONS)
  internal_order_resolution?: InternalOrderResolution;

  /** Required while a down payment invoice of the order holds money (AUT-4689). */
  @ApiPropertyOptional({ enum: DOWN_PAYMENT_RESOLUTIONS })
  @IsOptional()
  @IsIn(DOWN_PAYMENT_RESOLUTIONS)
  down_payment_resolution?: DownPaymentResolution;
}
