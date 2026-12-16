import { ValidateBy, type ValidationArguments } from 'class-validator';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real `YYYY-MM-DD` calendar day: 2026-02-30 and 2027-02-29 are rejected, 2028-02-29 is valid. */
export function isCalendarDateString(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

/**
 * Strict calendar day (`YYYY-MM-DD`). A day that does not exist is a 400 instead of rolling into the next month.
 * `summary` is the top-level `code` of the 400; the field issue code is `DATE_INVALID`.
 */
export function IsCalendarDate(summary: string): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isCalendarDate',
      validator: {
        validate: (value: unknown) => isCalendarDateString(value),
        defaultMessage: () => '$property must be a valid calendar date',
      },
    },
    { context: { summary, code: 'DATE_INVALID' } },
  );
}

/**
 * The property must not lie before `fromProperty` (both strict calendar days; the check passes while either is
 * missing or invalid, those are reported by `IsCalendarDate`). Reports `DATE_RANGE_REVERSED`.
 */
export function IsNotBeforeDate(fromProperty: string): PropertyDecorator {
  return ValidateBy(
    {
      name: 'isNotBeforeDate',
      constraints: [fromProperty],
      validator: {
        validate: (value: unknown, args?: ValidationArguments) => {
          const from = (args?.object as Record<string, unknown> | undefined)?.[
            fromProperty
          ];
          if (!isCalendarDateString(value) || !isCalendarDateString(from)) {
            return true;
          }
          return value >= from;
        },
        defaultMessage: () => '$property must not be before $constraint1',
      },
    },
    {
      context: { summary: 'DATE_RANGE_REVERSED', code: 'DATE_RANGE_REVERSED' },
    },
  );
}
