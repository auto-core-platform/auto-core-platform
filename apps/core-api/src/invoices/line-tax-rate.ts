import {
  LegalEntityCountry,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { resolveCountryPack } from '../common/country-pack/country-pack.registry.js';
import {
  loadDefaultRevenueGroups,
  type DefaultRevenueGroups,
  type RevenueGroupRef,
} from '../finance/default-revenue-groups.helpers.js';
import { resolveInvoiceTaxCountry } from '../sales/helpers/invoice-item-validation.helpers.js';

/** What a line without an own VAT rate is priced from (AUT-4343). */
export type LineTaxContext = {
  /** Standard rate of the country of the legal entity that owns the document. */
  countryRate: Prisma.Decimal;
  /** AUT-644: country of the legal entity; decides the core/Altteil rules. */
  country: LegalEntityCountry;
  defaults: DefaultRevenueGroups;
};

type TaxableLine = {
  type?: string | null;
  revenue_group_name?: string | null;
  revenueGroupName?: string | null;
  tax_rate?: Prisma.Decimal | number | string | null;
  taxRate?: Prisma.Decimal | number | string | null;
};

/** A legal entity without a country counts as Austrian, as in `allowedInvoiceTaxRates`. */
export function countryDefaultVatRate(
  country: LegalEntityCountry | null | undefined,
): Prisma.Decimal {
  return new Prisma.Decimal(
    resolveCountryPack(country ?? LegalEntityCountry.AT).defaultVatRate,
  );
}

export async function loadLineTaxContext(
  db: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
): Promise<LineTaxContext> {
  const [country, defaults] = await Promise.all([
    resolveInvoiceTaxCountry(db, tenantId, { site_id: siteId }),
    loadDefaultRevenueGroups(db, tenantId),
  ]);
  return {
    countryRate: countryDefaultVatRate(country),
    country: country ?? LegalEntityCountry.AT,
    defaults,
  };
}

/** Labor and ancillary-service lines take the default group configured in the finance settings (AUT-2595). */
function defaultGroupForLine(
  item: TaxableLine,
  defaults: DefaultRevenueGroups | undefined,
): RevenueGroupRef | undefined {
  if (item.type === WorkshopLineItemType.LABOR) return defaults?.labor;
  if (item.type === WorkshopLineItemType.FEE) return defaults?.fee;
  return undefined;
}

/**
 * The revenue group of a line. An explicit group name (e.g. shop supplies) wins; the source default only fills
 * lines without a name.
 */
export function lineRevenueGroup(
  item: TaxableLine,
  defaults: DefaultRevenueGroups | undefined,
): { name: string | null; group: RevenueGroupRef | undefined } {
  const name = item.revenue_group_name ?? item.revenueGroupName ?? null;
  return {
    name,
    group: name
      ? defaults?.named?.get(name)
      : defaultGroupForLine(item, defaults),
  };
}

/** Own rate of the line, else the rate of its revenue group, else the standard rate of the country. */
export function resolveLineTaxRate(
  line: TaxableLine,
  tax: LineTaxContext,
): Prisma.Decimal {
  return new Prisma.Decimal(
    line.tax_rate ??
      line.taxRate ??
      lineRevenueGroup(line, tax.defaults).group?.taxRate ??
      tax.countryRate,
  );
}

export function withLineTaxRates<T extends TaxableLine>(
  lines: readonly T[],
  tax: LineTaxContext,
): Array<T & { tax_rate: Prisma.Decimal }> {
  return lines.map((line) => ({
    ...line,
    tax_rate: resolveLineTaxRate(line, tax),
  }));
}

/** Guard for the money calculations: a line must have been priced by `withLineTaxRates` or carry its own rate. */
export function requireLineTaxRate(line: TaxableLine): Prisma.Decimal {
  const rate = line.tax_rate ?? line.taxRate;
  if (rate === null || rate === undefined) {
    throw new Error('Line has no VAT rate');
  }
  return new Prisma.Decimal(rate);
}
