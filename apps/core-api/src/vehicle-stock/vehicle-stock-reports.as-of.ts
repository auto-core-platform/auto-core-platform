import {
  AuditLogAction,
  Prisma,
  VehicleInventoryRole,
  VehicleStockStatus,
} from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  costBasisAt,
  costMissingAt,
  snapshotAt,
  stockSince,
} from './vehicle-stock-as-of.js';
import {
  averageDaysInStock,
  daysInStock,
  reportDayEnd,
  stockAgeBucket,
  stockDayStartAtOffset,
  type VehicleStockAgeBucket,
} from './vehicle-stock-reports.math.js';
import {
  ageTotalsByCompany,
  companyName,
  type ReportCompanies,
  type ReportCompany,
} from './vehicle-stock-reports.companies.js';
import {
  AGE_REPORT_SORT_FIELDS,
  pageIdsByValue,
  parseReportSort,
  reorderByIds,
} from './vehicle-stock-reports.sort.js';
import {
  loadStockSearchValues,
  stockVehicleSearchWhere,
} from './vehicle-stock-search.js';

const AGE_BUCKETS = [
  '0_30',
  '31_60',
  '61_90',
  '91_180',
  'over_180',
  'missing_date',
] as const;

export type AsOfReportInput = {
  tenantId: string;
  siteIds: string[];
  companies: ReportCompanies;
  /** The sites in the report before a company filter narrowed them; they decide about company columns. */
  reportSiteIds: string[];
  legalEntityId?: string;
  /** Sites the search may read its make, model and colour values from. */
  authorizedSiteIds: string[];
  asOf: string;
  dealerRoles: readonly VehicleInventoryRole[];
  inventory_role?: VehicleInventoryRole;
  stock_status?: VehicleStockStatus;
  bucket?: VehicleStockAgeBucket | 'over_90' | 'missing_date';
  sort?: string;
  q?: string;
  /** Only vehicles whose cost basis of that day is unknown. */
  missing_cost?: 'true';
  window: { page: number; limit: number; skip: number };
};

async function loadCandidates(
  prisma: PrismaService,
  input: AsOfReportInput,
  cutoff: Date,
) {
  const { tenantId } = input;
  const searchValues = await loadStockSearchValues(prisma, input.q, {
    tenant_id: tenantId,
    site_id: { in: input.authorizedSiteIds },
    inventory_role: { in: Object.values(VehicleInventoryRole) },
  });
  return prisma.vehicle.findMany({
    where: {
      tenant_id: tenantId,
      purchases: {
        some: { tenant_id: tenantId, received_at: { lt: cutoff } },
      },
      ...stockVehicleSearchWhere(input.q, searchValues),
    },
    include: {
      purchases: {
        where: { tenant_id: tenantId, received_at: { not: null } },
        select: {
          id: true,
          status: true,
          acquisition_kind: true,
          purchase_price: true,
          received_at: true,
          payable_cancelled_at: true,
          updatedAt: true,
        },
      },
      ledger_entries: { where: { tenant_id: tenantId } },
    },
  });
}

type Candidate = Awaited<ReturnType<typeof loadCandidates>>[number];

/** Audited states before the vehicle changes from the cutoff on, per vehicle, oldest first. */
async function loadChangesSince(
  prisma: PrismaService,
  tenantId: string,
  vehicleIds: string[],
  cutoff: Date,
): Promise<Map<string, Prisma.JsonValue[]>> {
  const entries = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'Vehicle',
      entity_id: { in: vehicleIds },
      action: AuditLogAction.UPDATE,
      occurred_at: { gte: cutoff },
    },
    orderBy: { occurred_at: 'asc' },
    select: { entity_id: true, before: true },
  });
  const byVehicle = new Map<string, Prisma.JsonValue[]>();
  for (const entry of entries) {
    const list = byVehicle.get(entry.entity_id) ?? [];
    list.push(entry.before);
    byVehicle.set(entry.entity_id, list);
  }
  return byVehicle;
}

/** The car as it stood in stock on the report day; null if it was not in stock then. */
function stockRow(
  vehicle: Candidate,
  changes: Prisma.JsonValue[],
  cutoff: Date,
) {
  const since = stockSince(vehicle.purchases, vehicle.ledger_entries, cutoff);
  if (!since) return null;
  const days = daysInStock(since, new Date(cutoff.getTime() - 1));
  return {
    vehicle,
    since,
    days,
    cost: costBasisAt(vehicle.purchases, vehicle.ledger_entries, cutoff),
    costMissing: costMissingAt(vehicle.purchases, cutoff),
    state: snapshotAt(vehicle, changes),
  };
}

type StockRow = NonNullable<ReturnType<typeof stockRow>>;

function inBucket(row: StockRow, bucket: AsOfReportInput['bucket']): boolean {
  if (!bucket) return true;
  if (bucket === 'over_90') return (row.days ?? 0) > 90;
  return stockAgeBucket(row.days) === bucket;
}

function matchesFilters(row: StockRow, input: AsOfReportInput): boolean {
  if (!row.state.site_id || !input.siteIds.includes(row.state.site_id))
    return false;
  const role = input.inventory_role;
  if (role && row.state.inventory_role !== role) return false;
  if (!input.dealerRoles.includes(row.state.inventory_role)) return false;
  if (input.missing_cost && !row.costMissing) return false;
  return !input.stock_status || row.state.stock_status === input.stock_status;
}

function knownCost(row: StockRow): Prisma.Decimal | null {
  return row.costMissing ? null : row.cost;
}

/** Ids of the requested page; without a sort the longest standing car comes first. */
function pageOfRows(rows: StockRow[], input: AsOfReportInput): StockRow[] {
  const sort = parseReportSort(input.sort, AGE_REPORT_SORT_FIELDS);
  const byCost = sort?.field === 'cost_basis';
  // A past day has no asking price, so that sort falls back to the default order.
  const direction =
    byCost || sort?.field === 'days_in_stock' ? sort.direction : 'desc';
  const ids = pageIdsByValue(
    rows.map((row) => ({
      id: row.vehicle.id,
      value: byCost ? knownCost(row) : new Prisma.Decimal(-row.since.getTime()),
    })),
    direction,
    input.window.skip,
    input.window.limit,
  );
  return reorderByIds(
    rows.map((row) => ({ id: row.vehicle.id, row })),
    ids,
  ).map((item) => item.row);
}

function sumCost(rows: StockRow[]): string {
  return rows
    .reduce((sum, row) => sum.add(row.cost), new Prisma.Decimal(0))
    .toFixed(2);
}

function summarize(base: StockRow[], selected: StockRow[], dayEnd: Date) {
  const aged = base.filter((row) => inBucket(row, 'over_90'));
  const selectedAged = selected.filter((row) => inBucket(row, 'over_90'));
  return {
    over_90_count: aged.length,
    over_90_cost_basis: sumCost(aged),
    bucket_counts: Object.fromEntries(
      AGE_BUCKETS.map((bucket) => [
        bucket,
        base.filter((row) => inBucket(row, bucket)).length,
      ]),
    ) as Record<(typeof AGE_BUCKETS)[number], number>,
    // Asking prices are not kept by day, so a past day has no calculated profit.
    page_calculated_profit_total: '0.00',
    totals: {
      count: selected.length,
      cost_basis: sumCost(selected),
      missing_cost_count: selected.filter((row) => row.costMissing).length,
      average_days_in_stock: averageDaysInStock(
        selected.map((row) => row.since),
        dayEnd,
      ),
      over_90_count: selectedAged.length,
      over_90_cost_basis: sumCost(selectedAged),
      over_90_share_percent:
        selected.length === 0
          ? null
          : Math.round((selectedAged.length / selected.length) * 1000) / 10,
    },
  };
}

/** Stock value per company over the selected vehicles; nothing to tell apart with one company. */
function companySummary(
  input: AsOfReportInput,
  siteCompanies: ReportCompany[],
  selected: StockRow[],
  cutoff: Date,
) {
  const list = siteCompanies.filter(
    (company) => !input.legalEntityId || company.id === input.legalEntityId,
  );
  if (list.length === 0) return {};
  return {
    by_company: ageTotalsByCompany(
      input.companies,
      list,
      selected.map((row) => ({
        site_id: row.state.site_id,
        stock_cost_basis: row.cost,
        stock_received_at: row.since,
      })),
      stockDayStartAtOffset(90, new Date(cutoff.getTime() - 1)),
    ),
  };
}

function toReportRow(
  row: StockRow,
  lotNames: ReadonlyMap<string, string>,
  company: string | undefined,
) {
  return {
    company_name: company,
    id: row.vehicle.id,
    make: row.vehicle.make,
    model: row.vehicle.model,
    year: row.vehicle.year,
    vin: row.vehicle.vin,
    plate: row.vehicle.plate,
    inventory_role: row.state.inventory_role,
    stock_status: row.state.stock_status,
    days_in_stock: row.days,
    missing_stock_in_date: false,
    stock_in_date: row.since.toISOString(),
    age_bucket: stockAgeBucket(row.days),
    cost_basis: knownCost(row)?.toFixed(2) ?? null,
    asking_price: null,
    asking_price_source: null,
    calculated_profit: null,
    location: lotNames.get(row.state.location_id ?? '') ?? null,
    site_id: row.state.site_id,
  };
}

async function loadLotNames(
  prisma: PrismaService,
  input: AsOfReportInput,
  rows: StockRow[],
): Promise<Map<string, string>> {
  const ids = rows.flatMap((row) => row.state.location_id ?? []);
  const lots = await prisma.storageLocation.findMany({
    where: {
      tenant_id: input.tenantId,
      site_id: { in: input.siteIds },
      id: { in: ids },
    },
    select: { id: true, name: true },
  });
  return new Map(lots.map((lot) => [lot.id, lot.name]));
}

/** The dealer stock of a past day with its totals. */
export async function stockAgeAsOf(
  prisma: PrismaService,
  input: AsOfReportInput,
) {
  const cutoff = reportDayEnd(input.asOf);
  const candidates = await loadCandidates(prisma, input, cutoff);
  const changes = await loadChangesSince(
    prisma,
    input.tenantId,
    candidates.map((vehicle) => vehicle.id),
    cutoff,
  );
  const base = candidates.flatMap((vehicle) => {
    const row = stockRow(vehicle, changes.get(vehicle.id) ?? [], cutoff);
    return row && matchesFilters(row, input) ? [row] : [];
  });
  const selected = base.filter((row) => inBucket(row, input.bucket));
  const pageRows = pageOfRows(selected, input);
  const lotNames = await loadLotNames(prisma, input, pageRows);
  const siteCompanies = input.companies.list(input.reportSiteIds);
  return {
    as_of: input.asOf,
    data: pageRows.map((row) =>
      toReportRow(
        row,
        lotNames,
        companyName(siteCompanies, input.companies.ofSite(row.state.site_id)),
      ),
    ),
    total: selected.length,
    summary: {
      ...summarize(base, selected, new Date(cutoff.getTime() - 1)),
      ...companySummary(input, siteCompanies, selected, cutoff),
    },
  };
}
