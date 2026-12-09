import type { Prisma } from '@prisma/client';
import {
  calendarYearInTimeZone,
  DEFAULT_INVOICE_TIME_ZONE,
} from '../sales/helpers/invoice-number.helpers.js';

export function formatPurchaseInvoiceNumber(
  year: number,
  suffix: number,
): string {
  return `ER-${year}-${suffix.toString().padStart(4, '0')}`;
}

/**
 * ER-YYYY-NNNN from the tenant/year counter. The upsert increments atomically, so
 * concurrent postings in one tenant never receive the same number.
 */
export async function allocatePurchaseInvoiceNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  now: Date = new Date(),
): Promise<string> {
  const year = calendarYearInTimeZone(now, DEFAULT_INVOICE_TIME_ZONE);
  const sequence = await tx.purchaseInvoiceSequence.upsert({
    where: { tenant_id_year: { tenant_id: tenantId, year } },
    update: { current: { increment: 1 } },
    create: { tenant_id: tenantId, year, current: 1 },
  });
  return formatPurchaseInvoiceNumber(year, sequence.current);
}
