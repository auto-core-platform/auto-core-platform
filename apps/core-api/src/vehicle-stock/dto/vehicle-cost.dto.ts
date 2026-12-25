import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { VehicleCostCategory } from '@prisma/client';

/** Categories a person can book; depreciation and bonus come only from the opening import. */
const BOOKABLE_COST_CATEGORIES = [
  VehicleCostCategory.PAINT,
  VehicleCostCategory.TRANSPORT,
  VehicleCostCategory.INSPECTION,
  VehicleCostCategory.REPAIR,
  VehicleCostCategory.OTHER,
] as const;

export class CreateVehicleCostDto {
  @ApiProperty({ description: 'Net amount in EUR, at most two decimals' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999.99)
  amount!: number;

  @ApiProperty({
    enum: BOOKABLE_COST_CATEGORIES,
    enumName: 'BookableVehicleCostCategory',
  })
  @IsIn(BOOKABLE_COST_CATEGORIES)
  category!: (typeof BOOKABLE_COST_CATEGORIES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  supplier?: string;

  @ApiPropertyOptional({ description: 'Receipt or invoice number' })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  documentReference?: string;

  @ApiPropertyOptional({ format: 'date', description: 'Defaults to today' })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
