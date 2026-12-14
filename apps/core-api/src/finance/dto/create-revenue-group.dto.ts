import {
  IsNumber,
  IsBoolean,
  IsOptional,
  Matches,
  Min,
  Max,
} from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ACCOUNT_NUMBER_PATTERN,
  ACCOUNTING_ACCOUNT_NUMBER_INVALID,
  REVENUE_GROUP_TAX_RATE_INVALID,
} from '../revenue-group.rules.js';

export const REVENUE_GROUP_TEXT_ERROR_CODES = {
  summary: 'REVENUE_GROUP_VALIDATION_FAILED',
  blank: 'REVENUE_GROUP_FIELD_BLANK',
  tooLong: 'REVENUE_GROUP_FIELD_TOO_LONG',
};

const TAX_RATE_ISSUE = {
  summary: REVENUE_GROUP_TAX_RATE_INVALID,
  code: REVENUE_GROUP_TAX_RATE_INVALID,
};
export const REVENUE_GROUP_ACCOUNT_FORMAT_ISSUE = {
  summary: REVENUE_GROUP_TEXT_ERROR_CODES.summary,
  code: ACCOUNTING_ACCOUNT_NUMBER_INVALID,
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
    {
      message: 'tax_rate must be a number with at most 2 decimal places',
      context: TAX_RATE_ISSUE,
    },
  )
  @Min(0, {
    message: 'tax_rate must not be less than 0',
    context: TAX_RATE_ISSUE,
  })
  @Max(100, {
    message: 'tax_rate must not be greater than 100',
    context: TAX_RATE_ISSUE,
  })
  tax_rate!: number;

  @ApiProperty()
  @TrimmedNonEmptyString(
    REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH,
    REVENUE_GROUP_TEXT_ERROR_CODES,
  )
  @Matches(ACCOUNT_NUMBER_PATTERN, {
    message: 'account_number must be 1 to 9 digits',
    context: REVENUE_GROUP_ACCOUNT_FORMAT_ISSUE,
  })
  account_number!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_default?: boolean;
}
