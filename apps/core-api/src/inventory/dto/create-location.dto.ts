import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { LocationType } from '@prisma/client';

export const LOCATION_TEXT_ERROR_CODES = {
  summary: 'LOCATION_VALIDATION_FAILED',
  blank: 'LOCATION_FIELD_BLANK',
  tooLong: 'LOCATION_FIELD_TOO_LONG',
};

export const LOCATION_NAME_MAX_LENGTH = 200;
export const LOCATION_CODE_MAX_LENGTH = 50;

export class CreateLocationDto {
  @TrimmedNonEmptyString(LOCATION_NAME_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  name!: string;

  @TrimmedNonEmptyString(LOCATION_CODE_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  code!: string;

  @IsEnum(LocationType)
  type!: LocationType;

  @IsUUID()
  @IsOptional()
  parentId?: string;
}
