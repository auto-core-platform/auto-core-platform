import { applyDecorators } from '@nestjs/common';
import { IsNumber, Max, Min, ValidateBy } from 'class-validator';

/** Largest amount PP allows for a price (document total cap, AUT-2495 R8); inside Decimal(10,2). */
export const MAX_INVENTORY_PRICE = 9_999_999.99;

export const PRICE_OUT_OF_RANGE = 'PRICE_OUT_OF_RANGE';
export const PRICE_TOO_PRECISE = 'PRICE_TOO_PRECISE';

/**
 * Inventory price: a number, at most `decimals` places (never rounded silently), 0 to 9.999.999,99.
 * The purchase price takes 4 (AUT-3264), the sales price 2.
 * Both failures are coded 400s with a `field_issues` entry at the field.
 */
export function InventoryPrice(decimals = 2): PropertyDecorator {
  return applyDecorators(
    IsNumber(),
    ValidateBy(
      {
        name: 'maxDecimals',
        validator: {
          // Not class-validator's maxDecimalPlaces: it throws on exponent notation such as 1e-7.
          validate: (value: unknown) =>
            typeof value !== 'number' ||
            !Number.isFinite(value) ||
            Number(value.toFixed(decimals)) === value,
          defaultMessage: () => '$property has too many decimal places',
        },
      },
      { context: { summary: PRICE_TOO_PRECISE, code: PRICE_TOO_PRECISE } },
    ),
    Min(0),
    Max(MAX_INVENTORY_PRICE, {
      message: '$property is too large',
      context: { summary: PRICE_OUT_OF_RANGE, code: PRICE_OUT_OF_RANGE },
    }),
  );
}
