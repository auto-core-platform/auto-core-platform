import { applyDecorators } from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { TrimTextToNull } from '../../common/validation/trimmed-text.js';

export const VEHICLE_FIELD_TOO_LONG = 'VEHICLE_FIELD_TOO_LONG';
export const VEHICLE_PLATE_INVALID = 'VEHICLE_PLATE_INVALID';

export const VEHICLE_PLATE_MAX_LENGTH = 15;
export const VEHICLE_MAKE_MODEL_MAX_LENGTH = 100;
export const VEHICLE_ENGINE_CODE_MAX_LENGTH = 50;

/** At most `max` characters; the 400 reports `VEHICLE_FIELD_TOO_LONG` for the field. */
export function VehicleMaxLength(max: number): PropertyDecorator {
  return MaxLength(max, {
    message: `$property must be at most ${max} characters`,
    context: { summary: VEHICLE_FIELD_TOO_LONG, code: VEHICLE_FIELD_TOO_LONG },
  });
}

/** A plate holds at most 15 characters and at least one letter or digit (it is searched by those). */
export function VehiclePlate(): PropertyDecorator {
  return applyDecorators(
    VehicleMaxLength(VEHICLE_PLATE_MAX_LENGTH),
    Matches(/[\p{L}\p{N}]/u, {
      message: '$property must contain a letter or digit',
      context: { summary: VEHICLE_PLATE_INVALID, code: VEHICLE_PLATE_INVALID },
    }),
  );
}

/** Optional text column that is trimmed and stored as null when blank; `limit` adds its length or format rule. */
export function NullableVehicleText(
  limit?: PropertyDecorator,
): PropertyDecorator {
  return applyDecorators(
    ApiProperty({ type: String, required: false, nullable: true }),
    TrimTextToNull(),
    IsString(),
    IsOptional(),
    ...(limit ? [limit] : []),
  );
}
