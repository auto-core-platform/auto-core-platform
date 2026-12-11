import { IsNumber, IsBoolean, IsOptional, Min, Max } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const REVENUE_GROUP_TEXT_ERROR_CODES = {
  summary: 'REVENUE_GROUP_VALIDATION_FAILED',
  blank: 'REVENUE_GROUP_FIELD_BLANK',
  tooLong: 'REVENUE_GROUP_FIELD_TOO_LONG',
};

export const REVENUE_GROUP_NAME_MAX_LENGTH = 200;
export const REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH = 50;

export class CreateRevenueGroupDto {
  @ApiProperty()
  @TrimmedNonEmptyString(
    REVENUE_GROUP_NAME_MAX_LENGTH,
    REVENUE_GROUP_TEXT_ERROR_CODES,
  )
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
  @TrimmedNonEmptyString(
    REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH,
    REVENUE_GROUP_TEXT_ERROR_CODES,
  )
  account_number!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}
