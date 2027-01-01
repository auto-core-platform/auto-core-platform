import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assertNotInLockedFiscalPeriod,
  isInLockedFiscalPeriod,
  type FiscalLock,
} from '../finance/fiscal-lock.helpers.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';

/**
 * AUT-4613: supplier bills and credits have their own posting date. It decides the lock date check and the
 * accounting export; the document date keeps deciding due date, cash discount and duplicate check.
 */
export const POSTING_DATE_BEFORE_DOCUMENT_CODE =
  'PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE';

/** Calendar day of a date, as UTC midnight (the form of a `@db.Date` column). */
function calendarDay(date: Date): Date {
  return new Date(`${calendarDateInTimeZone(date)}T00:00:00.000Z`);
}

export function assertPostingDateNotBeforeDocument(
  postingDate: Date,
  documentDate: Date,
): void {
  if (calendarDay(postingDate) < calendarDay(documentDate)) {
    throw new BadRequestException({
      code: POSTING_DATE_BEFORE_DOCUMENT_CODE,
      message: 'The posting date must not be before the document date.',
    });
  }
}

/** The chosen day, else the document date, else (that day being closed for the caller) the first open day. */
function defaultedPostingDate(
  documentDate: Date,
  requested: Date | null,
  lock: FiscalLock | null,
): Date {
  if (requested) return calendarDay(requested);
  if (!lock || !isInLockedFiscalPeriod(documentDate, lock)) {
    return calendarDay(documentDate);
  }
  return new Date(lock.day.getTime() + 86_400_000);
}

/** The day to book on; refuses a day before the document date or on a day closed for the caller. */
export function resolvePostingDate(
  documentDate: Date,
  requested: Date | null,
  lock: FiscalLock | null,
): Date {
  const postingDate = defaultedPostingDate(documentDate, requested, lock);
  assertPostingDateNotBeforeDocument(postingDate, documentDate);
  assertNotInLockedFiscalPeriod(postingDate, lock);
  return postingDate;
}

/**
 * Value to store when a draft is saved: an omitted posting date keeps the chosen day, unless the new bill date
 * moved past it, which puts the draft back on the default.
 */
export function savedPostingDate(
  requested: string | null | undefined,
  stored: Date | null,
  documentDate: Date,
): Date | null {
  if (requested === undefined) {
    return stored && calendarDay(stored) >= calendarDay(documentDate)
      ? stored
      : null;
  }
  if (requested === null) return null;
  const postingDate = calendarDay(new Date(requested));
  assertPostingDateNotBeforeDocument(postingDate, documentDate);
  return postingDate;
}

/** `where` part selecting bills by posting date; rows without one count with their document date. */
export function billsPostedIn(range: {
  gte?: Date;
  lt: Date;
}): Prisma.PurchaseInvoiceWhereInput {
  return {
    OR: [{ posting_date: range }, { posting_date: null, invoice_date: range }],
  };
}

export function vendorCreditsPostedIn(range: {
  gte: Date;
  lt: Date;
}): Prisma.VendorCreditNoteWhereInput {
  return {
    OR: [{ posting_date: range }, { posting_date: null, credit_date: range }],
  };
}
