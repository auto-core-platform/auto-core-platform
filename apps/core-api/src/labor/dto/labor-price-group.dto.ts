import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Max,
  Min,
} from 'class-validator';

const trimString = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class LaborPriceGroupRateResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Hourly rate with two decimals' })
  hourly_rate!: number;

  @ApiProperty({ description: 'First day the rate applies (YYYY-MM-DD)' })
  valid_from!: string;
}

export class LaborPriceGroupRateImpactResponseDto {
  @ApiProperty({
    description:
      'Open labor lines of the group customers whose stored rate differs from the new rate',
  })
  open_positions!: number;
}

export class LaborPriceGroupRateImpactQueryDto {
  @ApiProperty({ minimum: 0 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? Number(value) : value,
  )
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  hourly_rate!: number;

  @ApiProperty({ description: 'First day the new rate applies (YYYY-MM-DD)' })
  @Matches(DATE_ONLY)
  valid_from!: string;
}

export class LaborPriceGroupResponseDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  code!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ description: 'Hourly rate valid today, two decimals' })
  hourly_rate!: number;

  @ApiProperty({
    type: [LaborPriceGroupRateResponseDto],
    description: 'Rate history and planned changes, newest first',
  })
  rates!: LaborPriceGroupRateResponseDto[];

  @ApiProperty()
  is_active!: boolean;

  @ApiProperty()
  created_at!: Date;

  @ApiProperty()
  updated_at!: Date;
}

export class LaborPriceGroupsResponseDto {
  @ApiProperty({ type: [LaborPriceGroupResponseDto] })
  data!: LaborPriceGroupResponseDto[];
}

export class CreateLaborPriceGroupDto {
  @ApiProperty({ description: 'Code, unique per tenant' })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code!: string;

  @ApiProperty()
  @Transform(trimString)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @ApiProperty({ minimum: 0 })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  hourly_rate!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}

export class UpdateLaborPriceGroupDto {
  @ApiPropertyOptional()
  @Transform(trimString)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code?: string;

  @ApiPropertyOptional()
  @Transform(trimString)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ minimum: 0 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(99999999.99)
  hourly_rate?: number;

  @ApiPropertyOptional({
    description:
      'First day the new hourly rate applies (YYYY-MM-DD); default today',
  })
  @IsOptional()
  @Matches(DATE_ONLY)
  valid_from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
