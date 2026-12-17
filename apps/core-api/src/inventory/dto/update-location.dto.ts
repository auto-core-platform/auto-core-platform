import { IsBoolean, IsEnum, IsOptional, IsUUID } from 'class-validator';
import {
  LOCATION_CODE_MAX_LENGTH,
  LOCATION_NAME_MAX_LENGTH,
  LOCATION_TEXT_ERROR_CODES,
  UpperCaseLocationCode,
} from './create-location.dto.js';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { LocationType } from '@prisma/client';

export class UpdateLocationDto {
  @IsOptional()
  @TrimmedNonEmptyString(LOCATION_NAME_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  name?: string;

  @IsOptional()
  @UpperCaseLocationCode()
  @TrimmedNonEmptyString(LOCATION_CODE_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  code?: string;

  @IsEnum(LocationType)
  @IsOptional()
  type?: LocationType;

  @IsUUID()
  @IsOptional()
  parentId?: string;

  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
