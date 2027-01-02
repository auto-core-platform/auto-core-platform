import {
  addIsoDays,
  formatLocalDate,
  isoWeekdayFromUtcDate,
  parseLocalDate,
} from '../workshop-planner.time.js';
import { localMidnightUtc } from '../../tyre-storage/tyre-prepare-list.read.js';

export const WITHDRAWAL_PERIOD_DAYS = 14;

/** A period that would end on a Saturday or Sunday ends on the Monday (Regulation 1182/71 Art. 3(4)). */
function nextWorkingDay(isoDate: string): string {
  const { year, month, day } = parseLocalDate(isoDate);
  const weekday = isoWeekdayFromUtcDate(year, month, day);
  return weekday >= 6 ? addIsoDays(isoDate, 8 - weekday) : isoDate;
}

/**
 * The first instant after the withdrawal period: local midnight after the 14th day, not counting the day of the
 * contract. Public holidays do not move the end yet.
 */
export function withdrawalEndsAt(concludedAt: Date, timeZone: string): Date {
  const lastDay = nextWorkingDay(
    addIsoDays(formatLocalDate(concludedAt, timeZone), WITHDRAWAL_PERIOD_DAYS),
  );
  return localMidnightUtc(timeZone, addIsoDays(lastDay, 1));
}
