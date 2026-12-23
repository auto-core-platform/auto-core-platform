import type { LegalEntityCountry, Prisma } from '@prisma/client';
import {
  allowedInvoiceTaxRates,
  assertInvoiceLineTaxRateAllowed,
} from '../sales/helpers/invoice-item-validation.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/**
 * AUT-4368: rejects a new or changed line rate the country of the site does not have. An unchanged stored rate passes:
 * invoiced lines keep the rate they were billed at.
 */
export async function assertLineTaxRatesAllowed(
  prisma: Pick<PrismaService, 'site' | 'workshopTaskLineItem'>,
  tenantId: string,
  siteId: string,
  taskId: string,
  items: ReadonlyArray<{ id?: string; taxRate?: number }>,
): Promise<void> {
  if (items.every((item) => item.taxRate === undefined)) return;
  const stored = await prisma.workshopTaskLineItem.findMany({
    where: { tenant_id: tenantId, workshop_task_id: taskId },
    select: { id: true, tax_rate: true },
  });
  const storedRates = new Map(
    stored.map((line) => [line.id, line.tax_rate?.toNumber()]),
  );
  const changed = [...items.entries()].filter(
    ([, item]) =>
      item.taxRate !== undefined &&
      (!item.id || storedRates.get(item.id) !== item.taxRate),
  );
  if (changed.length === 0) return;
  const site = await prisma.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  const allowed = allowedInvoiceTaxRates(site?.legal_entity.country_iso);
  for (const [index, item] of changed) {
    assertInvoiceLineTaxRateAllowed(item.taxRate!, index, allowed);
  }
}

/** Response fields of a line; absent for lines without a stored rate. */
export function lineTaxResponseFields(line: {
  tax_rate?: Prisma.Decimal | null;
  tax_reason?: string | null;
}): { taxRate?: number; taxReason?: string | null } {
  if (line.tax_rate == null) return {};
  return { taxRate: Number(line.tax_rate), taxReason: line.tax_reason ?? null };
}

/** `allowedTaxRates` of the order response, from the site of the order. */
export function orderTaxRateFields(
  site:
    | { legal_entity: { country_iso: LegalEntityCountry } | null }
    | null
    | undefined,
): { allowedTaxRates?: number[] } {
  return site
    ? {
        allowedTaxRates: [
          ...allowedInvoiceTaxRates(site.legal_entity?.country_iso),
        ],
      }
    : {};
}
