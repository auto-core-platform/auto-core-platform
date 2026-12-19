import { Prisma } from '@prisma/client';

export function calculateAvailableHours(
  days: readonly {
    scheduledMinutes: number;
    approvedLeaveMinutes: number;
    workshopClosed: boolean;
  }[],
): Prisma.Decimal {
  const availableMinutes = days.reduce((total, day) => {
    if (day.workshopClosed) {
      return total;
    }
    return total + Math.max(0, day.scheduledMinutes - day.approvedLeaveMinutes);
  }, 0);
  return new Prisma.Decimal(availableMinutes).dividedBy(60);
}

export function calculateUtilisation(
  clockedHours: Prisma.Decimal,
  availableHours: Prisma.Decimal,
): Prisma.Decimal | null {
  if (availableHours.isZero()) {
    return null;
  }
  return clockedHours.dividedBy(availableHours).mul(100);
}

/** Below this much clocked time, Leistungsgrad and Erlös/Std. gestempelt are not meaningful (null). */
export const MIN_CLOCKED_HOURS_FOR_RATIOS = new Prisma.Decimal(1);

export function hasEnoughClockedHours(clockedHours: Prisma.Decimal): boolean {
  return clockedHours.greaterThanOrEqualTo(MIN_CLOCKED_HOURS_FOR_RATIOS);
}

export function calculateProductivity(
  soldHours: Prisma.Decimal,
  clockedHours: Prisma.Decimal,
): Prisma.Decimal | null {
  if (!hasEnoughClockedHours(clockedHours)) {
    return null;
  }
  return soldHours.dividedBy(clockedHours).mul(100);
}

export function calculateRevenuePerClockedHour(
  laborRevenue: Prisma.Decimal,
  clockedHours: Prisma.Decimal,
): Prisma.Decimal | null {
  if (!hasEnoughClockedHours(clockedHours)) {
    return null;
  }
  return laborRevenue.dividedBy(clockedHours);
}

type CalendarParts = {
  year: number;
  month: number;
  day: number;
};

const DATE_PARTS_FORMATTER_CACHE = new Map<string, Intl.DateTimeFormat>();

function calendarPartsAt(date: Date, timeZone: string): CalendarParts {
  let formatter = DATE_PARTS_FORMATTER_CACHE.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    DATE_PARTS_FORMATTER_CACHE.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(date);
  return {
    year: Number(parts.find((part) => part.type === 'year')?.value),
    month: Number(parts.find((part) => part.type === 'month')?.value),
    day: Number(parts.find((part) => part.type === 'day')?.value),
  };
}

function dateLabel({ year, month, day }: CalendarParts): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function localMidnightUtc(
  { year, month, day }: CalendarParts,
  timeZone: string,
): Date {
  const targetUtc = Date.UTC(year, month - 1, day);
  let guess = targetUtc;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const localParts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess));
    const value = (type: Intl.DateTimeFormatPartTypes) =>
      Number(localParts.find((part) => part.type === type)?.value);
    const representedUtc = Date.UTC(
      value('year'),
      value('month') - 1,
      value('day'),
      value('hour'),
      value('minute'),
      value('second'),
    );
    const nextGuess = targetUtc - (representedUtc - guess);
    if (nextGuess === guess) break;
    guess = nextGuess;
  }
  return new Date(guess);
}

function nextPeriodStart(
  localDate: CalendarParts,
  groupBy: 'week' | 'month',
): CalendarParts {
  if (groupBy === 'month') {
    return localDate.month === 12
      ? { year: localDate.year + 1, month: 1, day: 1 }
      : { year: localDate.year, month: localDate.month + 1, day: 1 };
  }
  const current = new Date(
    Date.UTC(localDate.year, localDate.month - 1, localDate.day),
  );
  const isoWeekday = current.getUTCDay() || 7;
  current.setUTCDate(current.getUTCDate() + (8 - isoWeekday));
  return {
    year: current.getUTCFullYear(),
    month: current.getUTCMonth() + 1,
    day: current.getUTCDate(),
  };
}

function periodLabel(
  localDate: CalendarParts,
  groupBy: 'week' | 'month',
): string {
  if (groupBy === 'month') {
    return `${localDate.year}-${String(localDate.month).padStart(2, '0')}`;
  }
  const monday = new Date(
    Date.UTC(localDate.year, localDate.month - 1, localDate.day),
  );
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() || 7) - 1));
  const thursday = new Date(monday);
  thursday.setUTCDate(thursday.getUTCDate() + 3);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  firstThursday.setUTCDate(
    firstThursday.getUTCDate() - ((firstThursday.getUTCDay() || 7) - 4),
  );
  const week =
    Math.floor((thursday.getTime() - firstThursday.getTime()) / 604_800_000) +
    1;
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

export type ReportPeriodBounds = {
  start: string;
  end: string;
  partial: boolean;
};

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Full calendar span of a "YYYY-Www" or "YYYY-MM" period key, or null for any other label. */
function fullPeriodSpan(period: string): { start: Date; end: Date } | null {
  const week = /^(\d{4})-W(\d{2})$/.exec(period);
  if (week) {
    const year = Number(week[1]);
    const jan4 = new Date(Date.UTC(year, 0, 4));
    const start = new Date(jan4);
    start.setUTCDate(
      jan4.getUTCDate() -
        ((jan4.getUTCDay() || 7) - 1) +
        (Number(week[2]) - 1) * 7,
    );
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    return { start, end };
  }
  const month = /^(\d{4})-(\d{2})$/.exec(period);
  if (month) {
    const year = Number(month[1]);
    const index = Number(month[2]) - 1;
    return {
      start: new Date(Date.UTC(year, index, 1)),
      end: new Date(Date.UTC(year, index + 1, 0)),
    };
  }
  return null;
}

/**
 * Days a period row actually covers: the week/month clamped to the report range.
 * partial = the range cuts the period short. Any other label (whole range) spans from..to.
 */
export function reportPeriodBounds(
  period: string,
  from: string,
  to: string,
): ReportPeriodBounds {
  const span = fullPeriodSpan(period);
  if (!span) return { start: from, end: to, partial: false };
  const fullStart = isoDay(span.start);
  const fullEnd = isoDay(span.end);
  const start = fullStart < from ? from : fullStart;
  const end = fullEnd > to ? to : fullEnd;
  return { start, end, partial: start !== fullStart || end !== fullEnd };
}

export function reportPeriodKey(
  isoDate: string,
  groupBy: 'week' | 'month',
): string {
  const [year, month, day] = isoDate.split('-').map(Number);
  return periodLabel({ year, month, day }, groupBy);
}

export function localDateStartUtc(isoDate: string, timeZone: string): Date {
  const [year, month, day] = isoDate.split('-').map(Number);
  return localMidnightUtc({ year, month, day }, timeZone);
}

export function localDateForInstant(date: Date, timeZone: string): string {
  return dateLabel(calendarPartsAt(date, timeZone));
}

/** Minutes since local midnight at `date` in the given time zone. */
export function localMinuteOfDay(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const read = (type: string) =>
    Number(parts.find((part) => part.type === type)?.value);
  return read('hour') * 60 + read('minute');
}

export function splitLaborIntervalByPeriod(
  startedAt: Date,
  endedAt: Date,
  timeZone: string,
  groupBy: 'week' | 'month',
): Array<{ period: string; hours: Prisma.Decimal }> {
  const startMs = startedAt.getTime();
  const endMs = endedAt.getTime();
  if (
    !Number.isFinite(startMs) ||
    !Number.isFinite(endMs) ||
    endMs <= startMs
  ) {
    return [];
  }

  const totals = new Map<string, number>();
  let segmentStart = startMs;
  while (segmentStart < endMs) {
    const localDate = calendarPartsAt(new Date(segmentStart), timeZone);
    const nextStart = localMidnightUtc(
      nextPeriodStart(localDate, groupBy),
      timeZone,
    ).getTime();
    const segmentEnd = Math.min(
      endMs,
      nextStart > segmentStart ? nextStart : endMs,
    );
    const key = periodLabel(localDate, groupBy);
    totals.set(key, (totals.get(key) ?? 0) + (segmentEnd - segmentStart));
    segmentStart = segmentEnd;
  }

  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([period, durationMs]) => ({
      period,
      hours: new Prisma.Decimal(durationMs).dividedBy(3_600_000),
    }));
}

export function averageDailyStockValue(
  dailyValues: readonly Prisma.Decimal[],
): Prisma.Decimal | null {
  if (dailyValues.length === 0) {
    return null;
  }
  const total = dailyValues.reduce(
    (sum, value) => sum.plus(value),
    new Prisma.Decimal(0),
  );
  return total.dividedBy(dailyValues.length);
}

export function calculatePartsTurnover(
  issuedCost: Prisma.Decimal,
  averageStockValue: Prisma.Decimal,
): Prisma.Decimal | null {
  if (averageStockValue.isZero()) {
    return null;
  }
  return issuedCost.dividedBy(averageStockValue);
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export function enumerateDates(from: string, to: string): string[] {
  const dates: string[] = [];
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T00:00:00.000Z`);
  for (
    let current = start;
    current <= end;
    current.setUTCDate(current.getUTCDate() + 1)
  ) {
    dates.push(toIsoDate(current));
  }
  return dates;
}
