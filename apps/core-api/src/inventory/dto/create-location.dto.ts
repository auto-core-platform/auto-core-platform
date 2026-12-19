import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsUUID, ValidateBy } from 'class-validator';
import { TrimmedNonEmptyString } from '../../common/decorators/trimmed-non-empty-string.decorator.js';
import { LocationType } from '@prisma/client';

export const LOCATION_TEXT_ERROR_CODES = {
  summary: 'LOCATION_VALIDATION_FAILED',
  blank: 'LOCATION_FIELD_BLANK',
  tooLong: 'LOCATION_FIELD_TOO_LONG',
};

export const LOCATION_NAME_MAX_LENGTH = 200;
export const LOCATION_CODE_MAX_LENGTH = 50;

export const LOCATION_CODE_INVALID_CHARS = 'LOCATION_CODE_INVALID_CHARS';
export const LOCATION_CODE_PATTERN = /^[A-Z0-9-]+$/;

/** Code is upper-cased before validation (so "vie-bin-01" is stored as "VIE-BIN-01"). */
export function UpperCaseLocationCode(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  );
}

/** Only A-Z, 0-9 and "-" (checked after upper-casing); blank is reported by the blank rule. */
export function LocationCodeChars(): PropertyDecorator {
  return applyDecorators(
    UpperCaseLocationCode(),
    ValidateBy(
      {
        name: 'matches',
        constraints: [],
        validator: {
          validate: (value: unknown) =>
            typeof value !== 'string' ||
            value === '' ||
            LOCATION_CODE_PATTERN.test(value),
          defaultMessage: () => '$property may only contain A-Z, 0-9 and "-"',
        },
      },
      {
        context: {
          summary: LOCATION_TEXT_ERROR_CODES.summary,
          code: LOCATION_CODE_INVALID_CHARS,
        },
      },
    ),
  );
}

export class CreateLocationDto {
  @TrimmedNonEmptyString(LOCATION_NAME_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  name!: string;

  @LocationCodeChars()
  @TrimmedNonEmptyString(LOCATION_CODE_MAX_LENGTH, LOCATION_TEXT_ERROR_CODES)
  code!: string;

  @IsEnum(LocationType)
  type!: LocationType;

  @IsUUID()
  @IsOptional()
  parentId?: string;
}
