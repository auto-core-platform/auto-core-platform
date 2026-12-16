const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function assertIsoDate(value: string, label: string): void {
  if (!ISO_DATE.test(value)) {
    throw new Error(`${label} must be YYYY-MM-DD`);
  }
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  if (
    Number.isNaN(parsed) ||
    new Date(parsed).toISOString().slice(0, 10) !== value
  ) {
    throw new Error(`${label} must be a valid calendar date`);
  }
}

export function inclusiveDayCount(from: string, to: string): number {
  return (
    (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) /
      86_400_000 +
    1
  );
}

export function addCalendarDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function monthEnd(isoDate: string): string {
  return siteLocalMonthBounds(isoDate).to;
}

/**
 * Comparison period (AUT-2595): full calendar months compare with the same number of months
 * directly before; any other range compares with the equally long range before it.
 */
export function previousComparisonPeriod(
  from: string,
  to: string,
): { from: string; to: string } {
  if (
    from.endsWith('-01') &&
    monthEnd(to) === to &&
    from.slice(0, 7) <= to.slice(0, 7)
  ) {
    const months =
      (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
      Number(to.slice(5, 7)) -
      Number(from.slice(5, 7)) +
      1;
    const start = new Date(`${from}T00:00:00.000Z`);
    start.setUTCMonth(start.getUTCMonth() - months);
    return {
      from: start.toISOString().slice(0, 10),
      to: addCalendarDays(from, -1),
    };
  }
  return previousPeriodOfSameLength(from, to);
}

function previousPeriodOfSameLength(
  from: string,
  to: string,
): { from: string; to: string } {
  const length = inclusiveDayCount(from, to);
  const previousTo = addCalendarDays(from, -1);
  const previousFrom = addCalendarDays(previousTo, -(length - 1));
  return { from: previousFrom, to: previousTo };
}

export function siteLocalMonthBounds(today: string): {
  from: string;
  to: string;
  periodLabel: string;
} {
  const periodLabel = today.slice(0, 7);
  const from = `${periodLabel}-01`;
  const nextMonthStart = new Date(`${from}T00:00:00.000Z`);
  nextMonthStart.setUTCMonth(nextMonthStart.getUTCMonth() + 1);
  const to = addCalendarDays(nextMonthStart.toISOString().slice(0, 10), -1);
  return { from, to, periodLabel };
}
