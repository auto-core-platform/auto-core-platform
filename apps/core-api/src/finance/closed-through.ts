import type { Prisma } from '@prisma/client';
import { loadLegalEntityPeriodDates } from './legal-entity-finance-settings.helpers.js';

/**
 * Last day of one company that is closed or in closing, whether or not the caller may still post there. For
 * hints only (AUT-4237: correct that month's VAT return); what may be booked is decided by `loadFiscalLock`.
 */
export async function closedThrough(
  db: Pick<Prisma.TransactionClient, 'legalEntityFinanceSettings'>,
  tenantId: string,
  legalEntityId: string,
): Promise<string | null> {
  const { lockDate, closingDate } = await loadLegalEntityPeriodDates(
    db,
    tenantId,
    legalEntityId,
  );
  const days = [lockDate, closingDate].flatMap((date) =>
    date ? [date.toISOString().slice(0, 10)] : [],
  );
  return days.sort().at(-1) ?? null;
}
