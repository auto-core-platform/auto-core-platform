import { UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  calendarDateInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';
import { loadLegalEntityLockDate } from './legal-entity-finance-settings.helpers.js';

/**
 * Compares calendar days, not instants: the lock day itself is closed.
 * `lockDate` is stored as start of day UTC of the lock calendar day.
 */
export function isInLockedFiscalPeriod(
  date: Date,
  lockDate: Date | null,
  timeZone: string = DEFAULT_INVOICE_TIME_ZONE,
): boolean {
  if (!lockDate) {
    return false;
  }
  return (
    calendarDateInTimeZone(date, timeZone) <=
    lockDate.toISOString().slice(0, 10)
  );
}

export function assertNotInLockedFiscalPeriod(
  date: Date,
  lockDate: Date | null,
  timeZone?: string,
): void {
  if (lockDate && isInLockedFiscalPeriod(date, lockDate, timeZone)) {
    throw new UnprocessableEntityException({
      code: 'FISCAL_PERIOD_LOCKED',
      message: `Transaction date ${date.toISOString()} is in a locked fiscal period.`,
      lockDate: lockDate.toISOString(),
      // Calendar day for the client copy (DE/EN), so the message can name the lock date.
      lockDay: lockDate.toISOString().slice(0, 10),
    });
  }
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

async function loadEffectiveLockDate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId?: string | null,
): Promise<Date | null> {
  if (legalEntityId) {
    return loadLegalEntityLockDate(tx, tenantId, legalEntityId);
  }
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { lock_date: true },
  });
  return settings?.lock_date ?? null;
}

/**
 * Locks the tenant finance row and asserts the date is open. With a legal entity (AUT-1651) only that
 * entity's lock date applies; without one the primary entity's mirrored tenant value is used.
 *
 * AUT-3314: with `fallbackDate` (the issue day) a date inside the lock is replaced by that day when it is open,
 * and the date to use is returned. The lock is not bypassed: a locked fallback still throws FISCAL_PERIOD_LOCKED.
 */
export async function lockFinanceSettingsAndAssertOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  date: Date,
  legalEntityId?: string | null,
  fallbackDate?: Date,
): Promise<Date> {
  await lockFinanceSettings(tx, tenantId);

  const lockDate = await loadEffectiveLockDate(tx, tenantId, legalEntityId);
  if (fallbackDate && isInLockedFiscalPeriod(date, lockDate)) {
    assertNotInLockedFiscalPeriod(fallbackDate, lockDate);
    return fallbackDate;
  }
  assertNotInLockedFiscalPeriod(date, lockDate);
  return date;
}
