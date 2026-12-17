import { applyDecorators } from '@nestjs/common';
import { IsString, MaxLength, ValidateBy } from 'class-validator';
import { assertIsoDate } from '../../finance/finance-revenue-report.period.js';

function isCalendarDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  try {
    assertIsoDate(value, 'date');
    return true;
  } catch {
    return false;
  }
}

/** Real calendar day as `YYYY-MM-DD` (rejects `2026-02-30` and non-date text). */
export function CalendarDate(): PropertyDecorator {
  return applyDecorators(
    IsString(),
    MaxLength(10),
    ValidateBy({
      name: 'isCalendarDate',
      validator: {
        validate: isCalendarDate,
        defaultMessage: () => '$property must be a valid date (YYYY-MM-DD)',
      },
    }),
  );
}
