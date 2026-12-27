import { Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MarginCreditEntry } from './vehicle-stock-reports.credits.js';

/** AUT-3623: the legal entities (companies) of a report, each with its own balance sheet. */
export type ReportCompany = { id: string; name: string };

export type ReportCompanies = {
  /** Company holding the site today. */
  ofSite: (siteId: string | null) => string | undefined;
  /** Name for a row's company column; absent for a business with one company. */
  nameOf: (companyId: string | undefined) => string | undefined;
  /** The business has more than one company. */
  hasSeveral: boolean;
  /**
   * Companies to total apart: those of the caller's sites plus those of the rows, by name.
   * Empty when that is only one, so such a business sees no difference.
   */
  list: (rowCompanyIds: Iterable<string | undefined>) => ReportCompany[];
};

export async function loadReportCompanies(
  prisma: Pick<PrismaService, 'legalEntity'>,
  tenantId: string,
  authorizedSiteIds: () => Promise<string[]>,
): Promise<ReportCompanies> {
  const entities = await prisma.legalEntity.findMany({
    where: { tenant_id: tenantId },
    select: {
      id: true,
      name: true,
      sites: { where: { tenant_id: tenantId }, select: { id: true } },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  const bySite = new Map(
    entities.flatMap((entity) =>
      entity.sites.map((site): [string, string] => [site.id, entity.id]),
    ),
  );
  const authorized =
    entities.length > 1 ? await authorizedSiteIds() : ([] as string[]);
  const own = new Set(authorized.map((siteId) => bySite.get(siteId)));
  const list = (rowCompanyIds: Iterable<string | undefined>) => {
    const ids = new Set([...own, ...rowCompanyIds]);
    const found = entities.filter((entity) => ids.has(entity.id));
    return found.length > 1 ? found.map(({ id, name }) => ({ id, name })) : [];
  };
  const names = new Map(
    list(bySite.values()).map((company) => [company.id, company.name]),
  );
  return {
    ofSite: (siteId) => (siteId ? bySite.get(siteId) : undefined),
    nameOf: (companyId) => (companyId ? names.get(companyId) : undefined),
    list,
    hasSeveral: entities.length > 1,
  };
}

/** A sale belongs to the company of its invoice; only old invoices without one follow the site. */
export function invoiceCompanyWhere(
  companyId: string,
): Prisma.InvoiceWhereInput {
  return {
    OR: [
      { legal_entity_id: companyId },
      { legal_entity_id: null, site: { legal_entity_id: companyId } },
    ],
  };
}

export function creditCompanyId(
  companies: ReportCompanies,
  entry: MarginCreditEntry,
): string | undefined {
  return (
    entry.note.original_invoice.legal_entity_id ??
    companies.ofSite(entry.sale.site_id)
  );
}

type AgeTotalsRow = {
  site_id: string | null;
  stock_cost_basis: Prisma.Decimal | null;
  stock_received_at: Date | null;
};

function costSum(rows: readonly AgeTotalsRow[]): string {
  return rows
    .reduce(
      (sum, row) => sum.add(row.stock_cost_basis ?? 0),
      new Prisma.Decimal(0),
    )
    .toFixed(2);
}

/** Stock value per company over the same vehicles as the report totals. */
export function ageTotalsByCompany(
  companies: ReportCompanies,
  list: readonly ReportCompany[],
  rows: readonly AgeTotalsRow[],
  agedBefore: Date,
) {
  return list.map((company) => {
    const own = rows.filter(
      (row) => companies.ofSite(row.site_id) === company.id,
    );
    const aged = own.filter(
      (row) => row.stock_received_at && row.stock_received_at < agedBefore,
    );
    return {
      legal_entity_id: company.id,
      name: company.name,
      count: own.length,
      cost_basis: costSum(own),
      over_90_count: aged.length,
      over_90_cost_basis: costSum(aged),
    };
  });
}
