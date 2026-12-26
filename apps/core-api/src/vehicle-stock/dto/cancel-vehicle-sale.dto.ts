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
  type DepositResolution,
} from '../vehicle-deposit.js';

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
}
