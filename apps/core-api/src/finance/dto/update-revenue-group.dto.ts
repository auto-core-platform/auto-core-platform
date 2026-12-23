import { Equals, IsBoolean, IsOptional, Matches } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { ACCOUNT_NUMBER_PATTERN } from '../revenue-group.rules.js';
import {
  REVENUE_GROUP_ACCOUNT_FORMAT_ISSUE,
  REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH,
  REVENUE_GROUP_NAME_MAX_LENGTH,
  REVENUE_GROUP_TEXT_ERROR_CODES,
} from './create-revenue-group.dto.js';

/** Name, account, active and default flag are editable; the tax rate is not (create a new group instead). */
export class UpdateRevenueGroupDto {
  @ApiPropertyOptional()
  @IsOptional()
  @TrimmedNonEmptyString(
    REVENUE_GROUP_NAME_MAX_LENGTH,
    REVENUE_GROUP_TEXT_ERROR_CODES,
  )
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @TrimmedNonEmptyString(
    REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH,
    REVENUE_GROUP_TEXT_ERROR_CODES,
  )
  @Matches(ACCOUNT_NUMBER_PATTERN, {
    message: 'account_number must be 1 to 9 digits',
    context: REVENUE_GROUP_ACCOUNT_FORMAT_ISSUE,
  })
  account_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;

  @ApiPropertyOptional({
    enum: [true],
    description:
      'Makes this active group the only default; a default is only replaced, never cleared.',
  })
  @IsOptional()
  @Equals(true)
  is_default?: boolean;
}
