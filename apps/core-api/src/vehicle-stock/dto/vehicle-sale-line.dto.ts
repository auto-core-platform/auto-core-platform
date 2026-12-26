import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VehicleSaleLineType } from '@prisma/client';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MAX_LINE_AMOUNT } from '../lines/vehicle-sale-line.rules.js';

/** The car's own line exists once per sale; only its price can change. */
export const ADDABLE_LINE_TYPES = [
  VehicleSaleLineType.ACCESSORY,
  VehicleSaleLineType.FITTING,
  VehicleSaleLineType.TRANSFER,
  VehicleSaleLineType.OTHER,
  VehicleSaleLineType.DISCOUNT,
] as const;

export class CreateVehicleSaleLineDto {
  @ApiProperty({ enum: ADDABLE_LINE_TYPES })
  @IsIn(ADDABLE_LINE_TYPES)
  line_type!: (typeof ADDABLE_LINE_TYPES)[number];

  @ApiProperty({ maxLength: 200 })
  @IsString()
  @MaxLength(200)
  description!: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(99_999)
  quantity?: number;

  @ApiProperty({
    description:
      'Gross unit price. A discount is entered as a positive amount.',
  })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_LINE_AMOUNT)
  unit_price_gross!: number;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Accessory only: the article of the parts store.',
  })
  @IsOptional()
  @IsUUID()
  catalog_item_id?: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Discount only. Omitted: the vehicle line.',
  })
  @IsOptional()
  @IsUUID()
  discount_target_line_id?: string;
}

export class PatchVehicleSaleLineDto {
  @ApiPropertyOptional({ maxLength: 200 })
  // Not `IsOptional`: that also lets `null` through, which is no description.
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(99_999)
  quantity?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(MAX_LINE_AMOUNT)
  unit_price_gross?: number;
}
