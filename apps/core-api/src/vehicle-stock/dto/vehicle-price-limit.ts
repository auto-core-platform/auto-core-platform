import { applyDecorators } from '@nestjs/common';
import { ValidateBy } from 'class-validator';

/** Largest amount a Decimal(12,2) price column holds. */
export const MAX_VEHICLE_PRICE = 9_999_999_999.99;

export const VEHICLE_PRICE_TOO_LARGE = 'VEHICLE_PRICE_TOO_LARGE';

/**
 * Caps a vehicle price field at the column precision. Only a finite number above the cap fails, so a missing or
 * non-numeric price is reported by `IsNumber` (`required` / `invalid_number`), never as "too large". The 400 carries
 * the code `VEHICLE_PRICE_TOO_LARGE` and a `field_issues` entry naming the field (see `createGlobalValidationPipe`).
 */
export function MaxVehiclePrice(): PropertyDecorator {
  return applyDecorators(
    ValidateBy(
      {
        name: 'maxVehiclePrice',
        validator: {
          validate: (value: unknown) =>
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            value <= MAX_VEHICLE_PRICE,
          defaultMessage: () => '$property is too large',
        },
      },
      {
        context: {
          summary: VEHICLE_PRICE_TOO_LARGE,
          code: VEHICLE_PRICE_TOO_LARGE,
        },
      },
    ),
  );
}
