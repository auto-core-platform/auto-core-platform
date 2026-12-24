import { addCalendarDays } from '../finance-revenue-report.period.js';

export type DashboardPeriod = { from: string; to: string };

/**
 * Current month up to `today` and the previous month up to the same day number
 * (clamped to its last day), so both sides cover the same span.
 */
export function dashboardRevenuePeriods(today: string): {
  current: DashboardPeriod;
  previous: DashboardPeriod;
} {
  const monthStart = `${today.slice(0, 7)}-01`;
  const previousEnd = addCalendarDays(monthStart, -1);
  const previousStart = `${previousEnd.slice(0, 7)}-01`;
  const sameDay = addCalendarDays(
    previousStart,
    Number(today.slice(8, 10)) - 1,
  );
  return {
    current: { from: monthStart, to: today },
    previous: {
      from: previousStart,
      to: sameDay < previousEnd ? sameDay : previousEnd,
    },
  };
}
