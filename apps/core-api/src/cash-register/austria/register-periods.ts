/**
 * Which period receipts an Austrian register owes (AUT-4500). All periods are calendar months and years
 * in Austrian time. The provider creates a close receipt when the first receipt of a new period is signed,
 * so a close signed in one month stands for the months before it.
 */
import { createHash } from 'node:crypto';
import {
  addCalendarDays,
  calendarDateInTimeZone,
} from '../../sales/helpers/invoice-number.helpers.js';
import { startOfDayInTimeZone } from '../../tyre-storage/tyre-due-workshop-order.js';

const VIENNA = 'Europe/Vienna';

export type CloseReceipt = {
  receipt_type: string;
  signed_at: Date;
  check_result: 'PENDING' | 'OK' | 'FAILED';
};

export type AnnualReceiptState = {
  year: number;
  check: 'MISSING' | 'PENDING' | 'FAILED' | 'OK';
  /** From 15 January until the check is positive. */
  overdue: boolean;
};

export function viennaDay(instant: Date): string {
  return calendarDateInTimeZone(instant, VIENNA);
}

export function viennaDayStart(day: string): Date {
  return startOfDayInTimeZone(new Date(`${day}T12:00:00.000Z`), VIENNA);
}

export function viennaDayEnd(day: string): Date {
  return new Date(viennaDayStart(addCalendarDays(day, 1)).getTime() - 1000);
}

const monthOf = (instant: Date) => viennaDay(instant).slice(0, 7);

export function previousMonth(month: string): string {
  return addCalendarDays(`${month}-01`, -1).slice(0, 7);
}

function nextMonth(month: string): string {
  return addCalendarDays(`${month}-28`, 4).slice(0, 7);
}

/**
 * A new month begins in Vienna before it does in UTC, and the provider does not say which clock its periods
 * follow (AUT-4494). Nothing is signed or archived for a new month until both clocks have reached it.
 */
export function monthHasBegun(now: Date): boolean {
  return now.toISOString().slice(0, 7) === viennaDay(now).slice(0, 7);
}

/** The annual receipt of last year, or null for a register that was not in use then. */
export function annualReceiptState(
  inUseFrom: Date,
  receipts: CloseReceipt[],
  now: Date,
): AnnualReceiptState | null {
  const today = viennaDay(now);
  const year = Number(today.slice(0, 4)) - 1;
  if (inUseFrom >= viennaDayStart(`${year + 1}-01-01`)) return null;
  const since = viennaDayStart(`${year}-12-31`);
  const found = receipts
    .filter((r) => r.receipt_type === 'YEARLY_CLOSE' && r.signed_at >= since)
    .sort((a, b) => a.signed_at.getTime() - b.signed_at.getTime())[0];
  const check = found?.check_result ?? 'MISSING';
  return {
    year,
    check,
    overdue: check !== 'OK' && today >= `${year + 1}-01-15`,
  };
}

/**
 * The month whose first receipt ACP still has to sign, so the provider closes what came before:
 * the current month, when nothing closed since it began or last year has no annual receipt yet.
 */
export function monthToOpen(
  inUseFrom: Date,
  receipts: CloseReceipt[],
  now: Date,
): string | null {
  const month = monthOf(now);
  const start = viennaDayStart(`${month}-01`);
  if (inUseFrom >= start || !monthHasBegun(now)) return null;
  const closed = receipts.some(
    (r) =>
      (r.receipt_type === 'MONTHLY_CLOSE' ||
        r.receipt_type === 'YEARLY_CLOSE') &&
      r.signed_at >= start,
  );
  const annual = annualReceiptState(inUseFrom, receipts, now);
  return closed && annual?.check !== 'MISSING' ? null : month;
}

/** Past months without their own monthly receipt. December is the annual receipt and counted there. */
export function missingMonthlyReceipts(
  inUseFrom: Date,
  receipts: CloseReceipt[],
  now: Date,
): string[] {
  const unused = receipts
    .filter((r) => r.receipt_type === 'MONTHLY_CLOSE')
    .map((r) => monthOf(r.signed_at))
    .sort();
  // On the first of a month the job may not have run yet.
  const last = previousMonth(monthOf(now));
  const until = viennaDay(now).endsWith('-01') ? previousMonth(last) : last;
  const missing: string[] = [];
  for (
    let month = monthOf(inUseFrom);
    month <= until;
    month = nextMonth(month)
  ) {
    if (month.endsWith('-12')) continue;
    const close = unused.findIndex((signed) => signed > month);
    if (close < 0) missing.push(month);
    else unused.splice(close, 1);
  }
  return missing;
}

/**
 * One id per register and day: a run repeated on the same day sends the same receipt, and a day after the
 * provider closed nothing a new one can be signed.
 */
export function periodReceiptId(registerId: string, day: string): string {
  const hex = createHash('sha256').update(`${registerId}:${day}`).digest('hex');
  // The provider takes UUIDs of version 4 only.
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}
