import { UnprocessableEntityException } from '@nestjs/common';
import {
  addCalendarDays,
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from './invoice-number.helpers.js';
import { DEFAULT_INVOICE_DUE_DAYS } from './invoice-line-items.helpers.js';
import {
  INVOICE_SUPPLY_ERROR_CODES,
  parseSupplyDate,
} from './invoice-supply-dates.helpers.js';

export const INVOICE_DUE_DATE_ERROR_CODE = 'INVOICE_DUE_BEFORE_INVOICE_DATE';

/** One rule for draft and issue: the due day is never before the invoice day (YYYY-MM-DD compares as text). */
export function assertDueNotBeforeInvoiceDate(
  dueDay: string,
  invoiceDay: string,
): void {
  if (dueDay < invoiceDay) {
    throw new UnprocessableEntityException({
      code: INVOICE_DUE_DATE_ERROR_CODE,
      message: 'Due date must not be before the invoice date',
    });
  }
}

/**
 * Draft header patch for the due date. `undefined` keeps the stored value, `null` resets to the
 * default term, a day is stored as set by hand.
 */
export function resolveDueDateUpdate(
  dueDate: string | null | undefined,
  invoiceDate: Date,
  timeZone = DEFAULT_INVOICE_TIME_ZONE,
): { due_date?: Date; due_date_manual?: boolean } {
  if (dueDate === undefined) return {};
  const invoiceDay = calendarDateInTimeZone(invoiceDate, timeZone);
  if (dueDate === null) {
    const dueDay = addCalendarDays(invoiceDay, DEFAULT_INVOICE_DUE_DAYS);
    return {
      due_date: new Date(`${dueDay}T12:00:00.000Z`),
      due_date_manual: false,
    };
  }
  const parsed = parseSupplyDate(
    dueDate,
    INVOICE_SUPPLY_ERROR_CODES.DUE_DATE_INVALID,
  );
  const dueDay = parsed.toISOString().slice(0, 10);
  assertDueNotBeforeInvoiceDate(dueDay, invoiceDay);
  return {
    due_date: new Date(`${dueDay}T12:00:00.000Z`),
    due_date_manual: true,
  };
}
