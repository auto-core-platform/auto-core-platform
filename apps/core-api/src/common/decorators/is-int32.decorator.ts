import { applyDecorators } from '@nestjs/common';
import { IsInt, Max, Min } from 'class-validator';
import { rangeErrorContext } from './value-range-error.js';

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;

/**
 * Integer that fits a Postgres `Int` column (optionally narrowed to `min`..`max`). Out-of-range input is a
 * 400 `VALUE_OUT_OF_RANGE` with the limits instead of a database overflow (500).
 */
export function IsInt32(min = INT32_MIN, max = INT32_MAX): PropertyDecorator {
  const context = rangeErrorContext(min, max);
  return applyDecorators(
    IsInt(),
    Min(min, { message: `$property must not be less than ${min}`, context }),
    Max(max, {
      message: `$property must not be greater than ${max}`,
      context,
    }),
  );
}
