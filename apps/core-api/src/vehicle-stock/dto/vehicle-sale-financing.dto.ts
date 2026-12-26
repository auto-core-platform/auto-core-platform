import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  VehicleSaleFinancingKind,
  VehicleSaleFinancingState,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MaxVehiclePrice, SalePriceNumber } from './vehicle-price-limit.js';

const trimmedOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/** A calendar day `YYYY-MM-DD`, or null. */
function OptionalDay(): PropertyDecorator {
  const decorators = [
    ApiPropertyOptional({ type: String, format: 'date', nullable: true }),
    IsOptional(),
    ValidateIf((_, value) => value != null),
    IsDateString({ strict: true }),
    Matches(/^\d{4}-\d{2}-\d{2}$/),
  ];
  return (target, key) => decorators.forEach((apply) => apply(target, key));
}

export class UpsertVehicleSaleFinancingDto {
  @ApiProperty({
    enum: VehicleSaleFinancingKind,
    enumName: 'VehicleSaleFinancingKind',
  })
  @IsEnum(VehicleSaleFinancingKind)
  kind!: VehicleSaleFinancingKind;

  @ApiProperty({
    enum: VehicleSaleFinancingState,
    enumName: 'VehicleSaleFinancingState',
  })
  @IsEnum(VehicleSaleFinancingState)
  state!: VehicleSaleFinancingState;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Loan: the bank.',
  })
  @Transform(trimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(120)
  bank_name?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: 'Loan: amount the bank pays.',
  })
  @Type(() => Number)
  @IsOptional()
  @ValidateIf((_, value) => value != null)
  @SalePriceNumber()
  @Min(0.01)
  @MaxVehiclePrice()
  financed_amount?: number | null;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Leasing: the company that buys and gets the invoice.',
  })
  @IsOptional()
  @IsUUID()
  leasing_company_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Leasing: who drives the car.',
  })
  @IsOptional()
  @IsUUID()
  driver_customer_id?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimmedOrNull)
  @IsOptional()
  @IsString()
  @MaxLength(60)
  contract_number?: string | null;

  @OptionalDay()
  approval_valid_until?: string | null;

  @OptionalDay()
  contract_ends_on?: string | null;

  @OptionalDay()
  planned_handover_on?: string | null;
}
