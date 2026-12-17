import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';

/** Receivables reference day: the Europe/Vienna calendar day, never server-local time (AUT-1075). */
const RECEIVABLES_TIME_ZONE = 'Europe/Vienna';

export const RECEIVABLE_BUCKETS = [
  'NOT_DUE',
  'DAYS_1_30',
  'DAYS_31_60',
  'DAYS_61_90',
  'DAYS_91_PLUS',
] as const;

export type ReceivableBucket = (typeof RECEIVABLE_BUCKETS)[number];

/** German age labels for the CSV; same wording as `locales/de/finance.json` receivables.buckets. */
export const RECEIVABLE_BUCKET_LABELS_DE: Record<ReceivableBucket, string> = {
  NOT_DUE: 'Nicht fällig',
  DAYS_1_30: '1–30 Tage',
  DAYS_31_60: '31–60 Tage',
  DAYS_61_90: '61–90 Tage',
  DAYS_91_PLUS: 'Über 90 Tage',
};

export function viennaToday(now: Date = new Date()): string {
  return calendarDateInTimeZone(now, RECEIVABLES_TIME_ZONE);
}

function daysBetween(fromDay: string, toDay: string): number {
  const from = Date.parse(`${fromDay}T00:00:00.000Z`);
  const to = Date.parse(`${toDay}T00:00:00.000Z`);
  return Math.round((to - from) / 86_400_000);
}

export function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

/** Days past the due day; due today or later is 0 (not overdue). */
export function daysOverdue(dueDay: string, today: string): number {
  return Math.max(0, daysBetween(dueDay, today));
}

export function bucketForDaysOverdue(days: number): ReceivableBucket {
  if (days <= 0) return 'NOT_DUE';
  if (days <= 30) return 'DAYS_1_30';
  if (days <= 60) return 'DAYS_31_60';
  if (days <= 90) return 'DAYS_61_90';
  return 'DAYS_91_PLUS';
}

/** Inclusive due-day range of a bucket, pushed into the query as a `due_date` range. */
export function bucketDueDayRange(
  bucket: ReceivableBucket,
  today: string,
): { from: string | null; to: string | null } {
  switch (bucket) {
    case 'NOT_DUE':
      return { from: today, to: null };
    case 'DAYS_1_30':
      return { from: addDays(today, -30), to: addDays(today, -1) };
    case 'DAYS_31_60':
      return { from: addDays(today, -60), to: addDays(today, -31) };
    case 'DAYS_61_90':
      return { from: addDays(today, -90), to: addDays(today, -61) };
    case 'DAYS_91_PLUS':
      return { from: null, to: addDays(today, -91) };
  }
}
