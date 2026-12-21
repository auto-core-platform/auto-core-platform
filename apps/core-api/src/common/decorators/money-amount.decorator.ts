import { applyDecorators } from '@nestjs/common';
import { IsNumber, Max, Min } from 'class-validator';
import { rangeErrorContext } from './value-range-error.js';

/** Largest value a `Decimal(precision, scale)` column holds. */
function maxDecimalValue(precision: number, scale: number): number {
  return Number(`${'9'.repeat(precision - scale)}.${'9'.repeat(scale)}`);
}

/**
 * Money amount for a `Decimal(precision, scale)` column: finite, at most `scale` decimals, `min`..`max`
 * (`min` defaults to 0, `max` to the column limit). Out-of-range input is a 400 `VALUE_OUT_OF_RANGE`.
 */
export function MoneyAmount(
  precision: number,
  scale: number,
  max = maxDecimalValue(precision, scale),
  min = 0,
): PropertyDecorator {
  const context = rangeErrorContext(min, max);
  return applyDecorators(
    IsNumber({
      maxDecimalPlaces: scale,
      allowNaN: false,
      allowInfinity: false,
    }),
    Min(min, { message: `$property must not be less than ${min}`, context }),
    Max(max, {
      message: `$property must not be greater than ${max}`,
      context,
    }),
  );
}
