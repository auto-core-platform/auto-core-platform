import type { LegalEntityCountry, Prisma } from '@prisma/client';
import {
  allowedInvoiceTaxRates,
  assertInvoiceLineTaxRateAllowed,
} from '../sales/helpers/invoice-item-validation.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** AUT-4368: rejects a line rate the country of the site does not have. */
export async function assertLineTaxRatesAllowed(
  prisma: Pick<PrismaService, 'site'>,
  tenantId: string,
  siteId: string,
  items: ReadonlyArray<{ taxRate?: number }>,
): Promise<void> {
  if (items.every((item) => item.taxRate === undefined)) return;
  const site = await prisma.site.findFirst({
    where: { id: siteId, tenant_id: tenantId },
    select: { legal_entity: { select: { country_iso: true } } },
  });
  const allowed = allowedInvoiceTaxRates(site?.legal_entity.country_iso);
  items.forEach((item, index) => {
    if (item.taxRate !== undefined) {
      assertInvoiceLineTaxRateAllowed(item.taxRate, index, allowed);
    }
  });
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
