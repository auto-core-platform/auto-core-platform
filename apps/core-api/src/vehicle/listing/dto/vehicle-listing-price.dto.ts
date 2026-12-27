import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsNumber, Max, Min } from 'class-validator';

export const VEHICLE_LISTING_PRICE_WARNINGS = [
  'LARGE_CHANGE',
  'BELOW_COST',
  'BELOW_FLOOR',
] as const;

export type VehicleListingPriceWarning =
  (typeof VEHICLE_LISTING_PRICE_WARNINGS)[number];

export class VehicleListingPriceCheckQueryDto {
  @ApiProperty({ type: Number, example: 18990 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999999.99)
  price_gross_eur!: number;
}

export class VehicleListingPriceCheckDto {
  @ApiProperty({ enum: VEHICLE_LISTING_PRICE_WARNINGS, isArray: true })
  warnings!: VehicleListingPriceWarning[];
}

export class VehicleListingPriceChangeDto {
  @ApiProperty({ type: String, format: 'date-time' })
  changed_at!: string;

  @ApiProperty({ type: String, nullable: true })
  changed_by_name!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '15990.00' })
  old_price_gross_eur!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '14990.00' })
  new_price_gross_eur!: string | null;
}

export class VehicleListingPriceHistoryDto {
  @ApiProperty({ type: [VehicleListingPriceChangeDto] })
  items!: VehicleListingPriceChangeDto[];
}
