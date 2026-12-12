import { applyDecorators } from '@nestjs/common';
import { Max } from 'class-validator';

/** Largest amount a Decimal(12,2) price column holds. */
export const MAX_VEHICLE_PRICE = 9_999_999_999.99;

export const VEHICLE_PRICE_TOO_LARGE = 'VEHICLE_PRICE_TOO_LARGE';

/**
 * Caps a vehicle price field at the column precision. The 400 carries the code `VEHICLE_PRICE_TOO_LARGE` and a
 * `field_issues` entry naming the field (see `createGlobalValidationPipe`), so the form can show it at the field.
 */
export function MaxVehiclePrice(): PropertyDecorator {
  return applyDecorators(
    Max(MAX_VEHICLE_PRICE, {
      message: '$property is too large',
      context: {
        summary: VEHICLE_PRICE_TOO_LARGE,
        code: VEHICLE_PRICE_TOO_LARGE,
      },
    }),
  );
}
