import { siteLocalMonthBounds } from '../finance-revenue-report.period.js';

export type GrossProfitRange = 'month' | 'ytd';
export type GrossProfitPeriod = { from: string; to: string };

/** Same calendar day one year earlier; 29 February becomes the 28th. */
function oneYearEarlier(isoDate: string): string {
  const year = Number(isoDate.slice(0, 4)) - 1;
  const month = isoDate.slice(5, 7);
  const last = siteLocalMonthBounds(`${year}-${month}-01`).to;
  const same = `${year}-${month}-${isoDate.slice(8, 10)}`;
  return same > last ? last : same;
}

/**
 * The chosen month (or January up to it) and the same period last year. A running month ends today
 * on both sides; a full month compares with the full month, so a leap day is not lost.
 */
export function grossProfitPeriods(
  month: string,
  range: GrossProfitRange,
  today: string,
): { current: GrossProfitPeriod; previous: GrossProfitPeriod } {
  const bounds = siteLocalMonthBounds(`${month}-01`);
  const running = today >= bounds.from && today < bounds.to;
  const from = range === 'ytd' ? `${month.slice(0, 4)}-01-01` : bounds.from;
  const to = running ? today : bounds.to;
  const previousTo = running
    ? oneYearEarlier(to)
    : siteLocalMonthBounds(oneYearEarlier(bounds.from)).to;
  return {
    current: { from, to },
    previous: { from: oneYearEarlier(from), to: previousTo },
  };
}
