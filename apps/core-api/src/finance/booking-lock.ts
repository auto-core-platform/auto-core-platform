import { Prisma } from '@prisma/client';
import { loadFiscalLock } from './fiscal-lock.helpers.js';
import {
  loadLegalEntityPeriodDates,
  loadPrimaryPeriodDates,
} from './legal-entity-finance-settings.helpers.js';

/** What a date field needs to offer only days the caller may book on, all as `yyyy-MM-dd` (AUT-4901). */
export type BookingLock = {
  /** Last day closed for the caller. */
  lockDay: string | null;
  /** Last day closed for everyone. */
  lockedUntil: string | null;
  /** Last day of the month in closing: closed for the caller when `lockDay` covers it, else still open to them. */
  closingUntil: string | null;
};

const isoDay = (date: Date | null | undefined): string | null =>
  date ? date.toISOString().slice(0, 10) : null;

export async function loadBookingLock(
  db: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string | null,
): Promise<BookingLock> {
  const dates = legalEntityId
    ? await loadLegalEntityPeriodDates(db, tenantId, legalEntityId)
    : await loadPrimaryPeriodDates(db, tenantId);
  const lock = await loadFiscalLock(db, tenantId, legalEntityId);
  return withoutPassedClosing({
    lockDay: isoDay(lock?.day),
    lockedUntil: isoDay(dates.lockDate),
    closingUntil: isoDay(dates.closingDate),
  });
}

/** A closing date the lock has passed closes nothing any more. */
function withoutPassedClosing(lock: BookingLock): BookingLock {
  const { closingUntil, lockedUntil } = lock;
  const isPassed = !closingUntil || closingUntil <= (lockedUntil ?? '');
  return { ...lock, closingUntil: isPassed ? null : closingUntil };
}

/** One document of several companies: a day must be open in all of them. */
export function strictestBookingLock(
  locks: readonly BookingLock[],
): BookingLock {
  const latest = (key: keyof BookingLock) =>
    locks
      .flatMap((lock) => lock[key] ?? [])
      .sort()
      .at(-1) ?? null;
  return withoutPassedClosing({
    lockDay: latest('lockDay'),
    lockedUntil: latest('lockedUntil'),
    closingUntil: latest('closingUntil'),
  });
}
