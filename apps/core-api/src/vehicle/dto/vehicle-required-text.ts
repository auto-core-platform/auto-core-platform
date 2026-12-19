import { applyDecorators } from '@nestjs/common';
import { IsNotEmpty } from 'class-validator';

/** AUT-2359: coded 400 for a blank make/model (summary code + `field_issues`). */
export const VEHICLE_VALIDATION_FAILED = 'VEHICLE_VALIDATION_FAILED';
export const VEHICLE_MAKE_REQUIRED = 'VEHICLE_MAKE_REQUIRED';
export const VEHICLE_MODEL_REQUIRED = 'VEHICLE_MODEL_REQUIRED';

/** Non-empty check (after `@TrimText`) that reports `code` as field issue of `VEHICLE_VALIDATION_FAILED`. */
export function VehicleRequiredText(code: string): PropertyDecorator {
  return applyDecorators(
    IsNotEmpty({
      message: '$property should not be empty',
      context: { summary: VEHICLE_VALIDATION_FAILED, code },
    }),
  );
}
