export type BookingPeriod = { from: string; to: string };

const DAY_MS = 24 * 60 * 60 * 1000;

function toMs(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Easter Sunday (Gregorian computus) as UTC ms. */
function easterSundayMs(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

/** TARGET2 closing days: New Year, Good Friday, Easter Monday, 1 May, 25 and 26 December. */
function isTargetHoliday(ms: number): boolean {
  const date = new Date(ms);
  const year = date.getUTCFullYear();
  const md = `${date.getUTCMonth() + 1}-${date.getUTCDate()}`;
  if (['1-1', '5-1', '12-25', '12-26'].includes(md)) return true;
  const easter = easterSundayMs(year);
  return ms === easter - 2 * DAY_MS || ms === easter + DAY_MS;
}

function isBankingDay(ms: number): boolean {
  const dow = new Date(ms).getUTCDay();
  return dow !== 0 && dow !== 6 && !isTargetHoliday(ms);
}

function hasBankingDay(fromMs: number, toMsInclusive: number): boolean {
  for (let ms = fromMs; ms <= toMsInclusive; ms += DAY_MS) {
    if (isBankingDay(ms)) return true;
  }
  return false;
}

/**
 * Day ranges (ISO dates, inclusive) that no statement period covers between the
 * earliest and the latest period. Ranges without a banking day (weekends and
 * TARGET holidays) are ignored.
 */
export function findBookingGaps(periods: BookingPeriod[]): BookingPeriod[] {
  const sorted = periods
    .map((p) => ({ from: toMs(p.from), to: toMs(p.to) }))
    .sort((a, b) => a.from - b.from);
  const gaps: BookingPeriod[] = [];
  let coveredTo: number | null = null;
  for (const period of sorted) {
    if (coveredTo !== null && period.from > coveredTo + DAY_MS) {
      const gapFrom = coveredTo + DAY_MS;
      const gapTo = period.from - DAY_MS;
      if (hasBankingDay(gapFrom, gapTo)) {
        gaps.push({ from: toIso(gapFrom), to: toIso(gapTo) });
      }
    }
    coveredTo = coveredTo === null ? period.to : Math.max(coveredTo, period.to);
  }
  return gaps;
}
