import type { Prisma } from '@prisma/client';
import {
  calendarYearInTimeZone,
  formatInvoiceNumber,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { eInvoiceFactsIncomplete } from './e-invoice-errors.js';

/**
 * The number `generateInvoiceNumber` would give now, read without a lock and without creating or
 * advancing anything (ADR-0054 §4).
 */
export async function previewInvoiceNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  owner: { siteId: string; legalEntityId: string },
  now = new Date(),
): Promise<string> {
  const settings = await tx.legalEntityFinanceSettings.findFirst({
    where: { tenant_id: tenantId, legal_entity_id: owner.legalEntityId },
    select: { invoice_prefix: true },
  });
  if (!settings) {
    throw eInvoiceFactsIncomplete('Invoice numbering is not configured.');
  }
  const timeZone = await resolveSiteTimeZone(tx, tenantId, owner.siteId);
  const year = calendarYearInTimeZone(now, timeZone);
  const sequence = await tx.invoiceSequence.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: owner.legalEntityId,
      year: settings.invoice_prefix.includes('{YYYY}') ? year : 0,
    },
    select: { current: true },
  });
  return formatInvoiceNumber(
    settings.invoice_prefix,
    year,
    (sequence?.current ?? 0) + 1,
  );
}
