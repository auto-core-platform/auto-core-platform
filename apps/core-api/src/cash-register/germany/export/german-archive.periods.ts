import { businessDay } from '../../cash-day.js';

/** Calendar days and months of a German register (AUT-4495). */

export function germanDay(instant: Date): string {
  return businessDay(instant, 'DE');
}

/** `month` is "YYYY-MM". */
export function monthDays(month: string): { from: string; to: string } {
  const [year, number] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
}

export function monthBefore(day: string): string {
  const [year, month] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, 1)).toISOString().slice(0, 7);
}

/** The provider deletes register data after three months: the first day it still has. */
export function providerDataFrom(today: string): string {
  const [year, month, day] = today.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - 3, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 4, Math.min(day, last)))
    .toISOString()
    .slice(0, 10);
}

/** A monthly TSE export waits for the closing of the open day, but not longer than this day. */
export const LAST_WAITING_DAY = 10;
