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

/**
 * Locks the tenant finance row and asserts the date is open. With a legal entity (AUT-1651) only that
 * entity's lock date applies; without one the primary entity's mirrored tenant value is used.
 */
export async function lockFinanceSettingsAndAssertOpen(
  tx: Prisma.TransactionClient,
  tenantId: string,
  date: Date,
  legalEntityId?: string | null,
): Promise<void> {
  await lockFinanceSettings(tx, tenantId);

  if (legalEntityId) {
    assertNotInLockedFiscalPeriod(
      date,
      await loadLegalEntityLockDate(tx, tenantId, legalEntityId),
    );
    return;
  }
  const settings = await tx.financeSettings.findFirst({
    where: { tenant_id: tenantId },
    select: { lock_date: true },
  });

  assertNotInLockedFiscalPeriod(date, settings?.lock_date ?? null);
}
