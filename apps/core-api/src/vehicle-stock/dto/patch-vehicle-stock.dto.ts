import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsIn,
  IsISO8601,
  Max,
  IsNumber,
  Matches,
  MaxLength,
  IsOptional,
  IsString,
  IsUUID,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  DEPOSIT_METHODS,
  DEPOSIT_RESOLUTIONS,
  PAY_BACK_METHODS,
  type PayBackMethod,
  type DepositMethod,
  type DepositResolution,
} from '../vehicle-deposit.js';
import { VehicleRegulatoryFieldsDto } from '../../vehicle/dto/vehicle-regulatory-fields.dto.js';

export class PatchVehicleStockDto extends VehicleRegulatoryFieldsDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  location_id?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  expectedLocationId?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  reserved_for_customer_id?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Customer of the reservation the client saw; null or omitted = it saw none. A reservation write that no longer matches is refused with 409 VEHICLE_RESERVATION_CHANGED.',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsUUID()
  expected_reserved_for_customer_id?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description:
      '`reserved_at` of the reservation the client saw; detects a newer reservation for the same customer.',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsISO8601({ strict: true })
  expected_reserved_at?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Last day the reservation holds (YYYY-MM-DD).',
  })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  reserved_until?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MaxLength(500)
  reservation_note?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99_999_999.99)
  reservation_deposit?: number | null;

  @ApiPropertyOptional({ enum: DEPOSIT_METHODS, nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsIn(DEPOSIT_METHODS)
  reservation_deposit_method?: DepositMethod | null;

  @ApiPropertyOptional({ format: 'date', nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  reservation_deposit_received_on?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsString()
  @MaxLength(100)
  reservation_deposit_receipt_number?: string | null;

  /** Required when a held deposit leaves the reservation (lifted, other customer or removed). */
  @ApiPropertyOptional({ enum: DEPOSIT_RESOLUTIONS })
  @IsOptional()
  @IsIn(DEPOSIT_RESOLUTIONS)
  reservation_deposit_resolution?: DepositResolution;

  /** AUT-4688: required when the resolution is PAID_BACK. */
  @ApiPropertyOptional({ enum: PAY_BACK_METHODS })
  @IsOptional()
  @IsIn(PAY_BACK_METHODS)
  reservation_deposit_payback_method?: PayBackMethod;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  mileage?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  key_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  registration_certificate_no?: string;
}
