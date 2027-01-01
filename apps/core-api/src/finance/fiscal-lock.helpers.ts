import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';
import { mayPostInClosing } from './closing-permission.js';
import {
  loadLegalEntityPeriodDates,
  loadPrimaryPeriodDates,
} from './legal-entity-finance-settings.helpers.js';

/** What closes days of one company for the caller (AUT-4900). Null: every day is open. */
export type FiscalLock = {
  /** Last day closed for the caller: the lock date, without the permission also the closing date. */
  day: Date;
  /** Closes its days for everyone. */
  lockDate: Date | null;
};

/** Both dates are stored as start of day UTC of their calendar day, and that day itself is closed. */
export function isOnOrBeforeDay(
  date: Date,
  lastDay: Date,
  timeZone: string = DEFAULT_INVOICE_TIME_ZONE,
): boolean {
  return (
    calendarDateInTimeZone(date, timeZone) <= lastDay.toISOString().slice(0, 10)
  );
}

export function isInLockedFiscalPeriod(
  date: Date,
  lock: FiscalLock | null,
  timeZone?: string,
): boolean {
  return lock !== null && isOnOrBeforeDay(date, lock.day, timeZone);
}

/** Refusals that say "this day is closed for you"; whoever handles one handles both. */
export const FISCAL_PERIOD_CLOSED_CODES = [
  'FISCAL_PERIOD_LOCKED',
  'FISCAL_PERIOD_IN_CLOSING',
] as const;
export type FiscalPeriodClosedCode =
  (typeof FISCAL_PERIOD_CLOSED_CODES)[number];

/** The refusal of a closed day with its last closed day, or null for any other error. */
export function readFiscalPeriodClosed(
  error: unknown,
): { code: FiscalPeriodClosedCode; lockDay?: string } | null {
  if (!(error instanceof UnprocessableEntityException)) return null;
  const body = error.getResponse() as { code?: string; lockDay?: string };
  const code = FISCAL_PERIOD_CLOSED_CODES.find((known) => known === body.code);
  return code ? { code, lockDay: body.lockDay } : null;
}

export function assertNotInLockedFiscalPeriod(
  date: Date,
  lock: FiscalLock | null,
  timeZone?: string,
): void {
  if (!lock || !isInLockedFiscalPeriod(date, lock, timeZone)) return;
  const isLockedForAll =
    lock.lockDate !== null && isOnOrBeforeDay(date, lock.lockDate, timeZone);
  // The date the refusal names: a locked day is never explained with the closing date.
  const lastDay = (isLockedForAll && lock.lockDate) || lock.day;
  const code: FiscalPeriodClosedCode = isLockedForAll
    ? 'FISCAL_PERIOD_LOCKED'
    : 'FISCAL_PERIOD_IN_CLOSING';
  throw new UnprocessableEntityException({
    code,
    message: isLockedForAll
      ? `Transaction date ${date.toISOString()} is in a locked fiscal period.`
      : `Transaction date ${date.toISOString()} is in a month in closing; only accounting may book there.`,
    lockDate: lastDay.toISOString(),
    // Calendar day for the client copy (DE/EN), so the message can name the lock or closing date.
    lockDay: lastDay.toISOString().slice(0, 10),
  });
}

export async function lockFinanceSettings(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- ADR-0023 issuance must serialize with tenant-qualified finance_settings row lock.
  await tx.$queryRaw`
    SELECT id
    FROM finance_settings
    WHERE tenant_id = ${tenantId}
    FOR UPDATE
  `;
}

/**
 * The one rule of ADR-0003 (AUT-4900): the lock date closes its days for everyone, the closing date for everyone
 * without `finance.closing.post`. Without a legal entity the primary one applies.
 */
export async function loadFiscalLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId?: string | null,
): Promise<FiscalLock | null> {
  const { lockDate, closingDate } = legalEntityId
    ? await loadLegalEntityPeriodDates(tx, tenantId, legalEntityId)
    : await loadPrimaryPeriodDates(tx, tenantId);
  const closesForCaller =
    closingDate !== null &&
    (!lockDate || closingDate > lockDate) &&
    !mayPostInClosing();
  const day = closesForCaller ? closingDate : lockDate;
  return day && { day, lockDate };
}

/** Locks the tenant finance row and reads what closes days of the entity, to choose a booking day under it. */
export async function lockFinanceSettingsAndLoadFiscalLock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId?: string | null,
): Promise<FiscalLock | null> {
  await lockFinanceSettings(tx, tenantId);
  return loadFiscalLock(tx, tenantId, legalEntityId);
}

/**
 * Locks the tenant finance row and asserts the date is open. With a legal entity (AUT-1651) only that
 * entity's dates apply; without one those of the primary entity.
 *
 * AUT-3315: `date: null` means the issue day. It is read only once the row lock is held, so documents
 * numbered under this lock never get an earlier day than a lower number. Returns the date checked.
 */
export async function lockFinanceSettingsAndAssertOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  date: Date | null,
  legalEntityId?: string | null,
): Promise<Date> {
  const lock = await lockFinanceSettingsAndLoadFiscalLock(
    tx,
    tenantId,
    legalEntityId,
  );
  const effectiveDate = date ?? new Date();
  assertNotInLockedFiscalPeriod(effectiveDate, lock);
  return effectiveDate;
}
