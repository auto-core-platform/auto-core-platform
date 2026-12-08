export type BookingPeriod = { from: string; to: string };

const DAY_MS = 24 * 60 * 60 * 1000;

function toMs(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`);
}

function toIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function hasWeekday(fromMs: number, toMsInclusive: number): boolean {
  for (let ms = fromMs; ms <= toMsInclusive; ms += DAY_MS) {
    const dow = new Date(ms).getUTCDay();
    if (dow !== 0 && dow !== 6) return true;
  }
  return false;
}

/**
 * Booking-day ranges (ISO dates, inclusive) that no import covers between the
 * earliest and the latest period. Ranges made only of weekend days are ignored
 * because banks book on business days.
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
      if (hasWeekday(gapFrom, gapTo)) {
        gaps.push({ from: toIso(gapFrom), to: toIso(gapTo) });
      }
    }
    coveredTo = coveredTo === null ? period.to : Math.max(coveredTo, period.to);
  }
  return gaps;
}
