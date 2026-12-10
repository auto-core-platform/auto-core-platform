import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { VehicleCostCategory } from '@prisma/client';

export class CreateVehicleCostDto {
  @ApiProperty({ description: 'Net amount in EUR, at most two decimals' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(9999999.99)
  amount!: number;

  @ApiProperty({ enum: VehicleCostCategory, enumName: 'VehicleCostCategory' })
  @IsEnum(VehicleCostCategory)
  category!: VehicleCostCategory;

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
