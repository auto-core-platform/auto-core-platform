import { IsBoolean, IsOptional } from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import {
  REVENUE_GROUP_ACCOUNT_NUMBER_MAX_LENGTH,
  REVENUE_GROUP_NAME_MAX_LENGTH,
  REVENUE_GROUP_TEXT_ERROR_CODES,
} from './create-revenue-group.dto.js';

/** Name, account and active flag are editable; the tax rate is not (create a new group instead). */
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
  account_number?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  is_active?: boolean;
}
