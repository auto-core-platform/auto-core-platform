/**
 * AUT-3007: an open shift (HR attendance or mechanic labor entry) is closed
 * automatically only after it has been open for more than 14 hours, so a night
 * shift across midnight stays open. The shift-close jobs run hourly.
 */
export const OPEN_SHIFT_MAX_AGE_MS = 14 * 60 * 60 * 1000;

export function openShiftCutoff(now: Date): Date {
  return new Date(now.getTime() - OPEN_SHIFT_MAX_AGE_MS);
}
