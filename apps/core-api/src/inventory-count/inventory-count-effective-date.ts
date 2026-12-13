import { BadRequestException } from '@nestjs/common';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

/** A Stichtag may lie this many years before today ... */
export const EFFECTIVE_DATE_MAX_YEARS_BACK = 1;
/** ... and this many months after today (Europe/Vienna calendar day). */
export const EFFECTIVE_DATE_MAX_MONTHS_AHEAD = 3;

/** `YYYY-MM-DD` shifted by whole months; a missing day (31st) is clamped to the month's last day. */
function addIsoMonths(isoDay: string, months: number): string {
  const [year, month, day] = isoDay.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = total % 12;
  const lastDay = new Date(
    Date.UTC(targetYear, targetMonth + 1, 0),
  ).getUTCDate();
  const date = new Date(
    Date.UTC(targetYear, targetMonth, Math.min(day, lastDay)),
  );
  return date.toISOString().slice(0, 10);
}

/** Earliest and latest allowed Stichtag (inclusive) for the Europe/Vienna day of `now`. */
export function effectiveDateBounds(now: Date): { min: string; max: string } {
  const today = viennaIsoDay(now);
  return {
    min: addIsoMonths(today, -12 * EFFECTIVE_DATE_MAX_YEARS_BACK),
    max: addIsoMonths(today, EFFECTIVE_DATE_MAX_MONTHS_AHEAD),
  };
}

/** Rejects a Stichtag that is practically always a typo (far past or far future). */
export function assertEffectiveDateInRange(
  effectiveDate: string,
  now: Date = new Date(),
): void {
  const day = effectiveDate.slice(0, 10);
  const { min, max } = effectiveDateBounds(now);
  if (day < min || day > max) {
    throw new BadRequestException({
      code: 'INVENTORY_COUNT_EFFECTIVE_DATE_OUT_OF_RANGE',
      message: `effectiveDate must be between ${min} and ${max}.`,
      minDate: min,
      maxDate: max,
    });
  }
}
