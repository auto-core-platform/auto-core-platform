import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDate,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MaxVehiclePrice } from './vehicle-price-limit.js';
import { Transform, Type } from 'class-transformer';

/** ISO 3779 VIN: 17 characters, no I, O or Q. */
const VIN_PATTERN = /^[A-HJ-NPR-Z0-9]{17}$/;

export class UpsertVehicleSaleTradeInDto {
  @ApiProperty({
    description:
      'Trade-in allowance credited to the buyer for their own vehicle (EUR). Greater than zero and not above the sale price.',
    minimum: 0.01,
  })
  @Type(() => Number)
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  allowance!: number;

  @ApiPropertyOptional({
    description:
      'AT only: what the vehicle is actually worth, if less than the allowance (EUR). Margin VAT uses it; the customer pays the same. Ignored in DE.',
    minimum: 0.01,
  })
  @Type(() => Number)
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @MaxVehiclePrice()
  actual_value?: number;

  @ApiProperty({ description: 'VIN of the trade-in vehicle (17 characters).' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(VIN_PATTERN, {
    message: 'vin must be a 17-character VIN without I, O or Q',
  })
  vin!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  make!: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  model!: string;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(1900)
  @Max(2100)
  year!: number;

  @ApiPropertyOptional()
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(0)
  mileage?: number;

  @ApiPropertyOptional({
    description: 'Condition agreed in the contract for the trade-in.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  agreed_condition?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    description: 'Last day the agreed value holds.',
  })
  @Type(() => Date)
  @IsOptional()
  @IsDate()
  valid_until?: Date;

  @ApiPropertyOptional({ type: String, format: 'date' })
  @Type(() => Date)
  @IsOptional()
  @IsDate()
  first_registration_date?: Date;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  plate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(50)
  color?: string;

  @ApiPropertyOptional({
    description:
      'Confirms that the known vehicle with this VIN is taken over although its data, owner, plate or mileage differ or it has open orders.',
  })
  @IsOptional()
  @IsBoolean()
  confirm_stock_data_overwrite?: boolean;
}
