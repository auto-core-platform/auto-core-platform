import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsBoolean,
  IsOptional,
  Min,
  Max,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateRevenueGroupDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({ minimum: 0, maximum: 100, example: 20 })
  @IsNumber(
    { maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false },
    { message: 'tax_rate must be a number with at most 2 decimal places' },
  )
  @Min(0, { message: 'tax_rate must not be less than 0' })
  @Max(100, { message: 'tax_rate must not be greater than 100' })
  tax_rate!: number;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  account_number!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}
