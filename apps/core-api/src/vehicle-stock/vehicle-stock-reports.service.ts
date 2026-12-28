import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceTaxMode,
  Prisma,
  VehicleInventoryRole,
  VehicleListingVatDisplay,
  VehiclePurchaseStatus,
  VehicleLedgerEntryType,
  VehicleSaleStatus,
  VehicleStockStatus,
  VehicleTaxScheme,
  type VehiclePurchaseTaxBasis,
} from '@prisma/client';
import { loadSiteVatRates } from './vehicle-sale-vat.js';
import { taxPurchasePrice } from './vehicle-cost.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  VehicleStockAgeReportQueryDto,
  VehicleStockMarginReportQueryDto,
} from './dto/vehicle-stock-reports.dto.js';
import {
  calculateAskingProfit,
  calculateGrossMargin,
  calculateMarginPercent,
  daysInStock,
  stockDayStartAtOffset,
  pickAskingPrice,
  reportIsoDay,
  averageDaysInStock,
  stockAgeBucket,
} from './vehicle-stock-reports.math.js';
import { stockAgeAsOf } from './vehicle-stock-reports.as-of.js';
import {
  loadStockSearchValues,
  stockVehicleSearchWhere,
} from './vehicle-stock-search.js';
import { deductibleInputVat, isNewOrDemo } from './vehicle-tax.js';
import { summarizeBySeller } from './vehicle-stock-reports.sellers.js';
import {
  AGE_REPORT_SORT_FIELDS,
  MARGIN_REPORT_SORT_FIELDS,
  pageIdsByValue,
  parseReportSort,
  reorderByIds,
  type AgeReportSortField,
  type MarginReportSortField,
  type ReportSort,
} from './vehicle-stock-reports.sort.js';
import {
  knownCostBasis,
  missingCostWhere,
} from './vehicle-stock-reports.missing-cost.js';
import {
  creditEntryMargin,
  marginCreditNoteSelect,
  sumCreditEntries,
  billCorrectionSelect,
  revenueNet,
  toBillCorrectionEntry,
  toCreditEntry,
  toReversalEntry,
  type MarginCreditEntry,
} from './vehicle-stock-reports.credits.js';
import {
  ageTotalsByCompany,
  companyName,
  companySiteIds,
  creditCompanyId,
  invoiceCompanyWhere,
  loadReportCompanies,
  type ReportCompanies,
  type ReportCompany,
} from './vehicle-stock-reports.companies.js';

const DEALER_ROLES = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
] as const;
/** Margin report buckets; UNKNOWN covers sales invoiced before the role snapshot existed. */
const MARGIN_ROLE_KEYS = ['USED', 'NEW', 'DEMO', 'UNKNOWN'] as const;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
/** A sale taken back into stock later (REVERSED) stays in the month it was invoiced (AUT-3607). */
const REPORTED_SALE_STATUSES = [
  VehicleSaleStatus.INVOICED,
  VehicleSaleStatus.REVERSED,
];
/** `siteId` value for all sites the caller is authorized for. */
const ALL_REPORT_SITES = 'ALL';

/**
 * Scope on top of the REST query. `siteId` is a site the caller is authorized for, or
 * `ALL` for every authorized site; when it is absent the active site is used. `offset`
 * is MCP only.
 */
type ReportScope = {
  siteId?: string;
  offset?: number;
};

export type VehicleStockAgeReportParams = VehicleStockAgeReportQueryDto &
  ReportScope & {
    /** Inclusive stock-in dates, both or neither. */
    stockReceivedFrom?: string;
    stockReceivedTo?: string;
  };

export type VehicleStockMarginReportParams = VehicleStockMarginReportQueryDto &
  ReportScope;

/** Page window for a REST page number, or for an MCP offset, which wins over the page number. */
function pageWindow(page?: number, limit?: number, offset?: number) {
  const safePage = page && page > 0 ? Math.floor(page) : 1;
  const safeLimit = Math.min(
    limit && limit > 0 ? Math.floor(limit) : DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
  );
  const skip =
    offset === undefined ? (safePage - 1) * safeLimit : Math.floor(offset);
  if (!Number.isSafeInteger(skip) || skip < 0) {
    throw new BadRequestException({
      code: 'VEHICLE_REPORT_PAGE_TOO_LARGE',
      message: 'page is too large for a safe report offset',
    });
  }
  return {
    page: Math.floor(skip / safeLimit) + 1,
    limit: safeLimit,
    skip,
  };
}

function paginationMeta(total: number, page: number, limit: number) {
  const totalPages = Math.ceil(total / limit);
  return {
    total,
    page,
    limit,
    pageSize: limit,
    totalPages,
    pageCount: totalPages,
  };
}

function dateAtDayOffset(days: number): Date {
  return stockDayStartAtOffset(days, new Date());
}

function stockDateFilter(bucket?: string): Prisma.VehicleWhereInput {
  if (!bucket) return {};
  if (bucket === 'missing_date') return { stock_received_at: null };
  const bounds: Record<string, readonly [number, number | null]> = {
    '0_30': [30, null],
    '31_60': [60, 30],
    '61_90': [90, 60],
    '91_180': [180, 90],
    over_180: [Number.POSITIVE_INFINITY, 180],
    over_90: [Number.POSITIVE_INFINITY, 90],
  };
  const [olderThanDays, newerThanDays] = bounds[bucket];
  const dateRange = {
    ...(newerThanDays === null ? {} : { lt: dateAtDayOffset(newerThanDays) }),
    ...(Number.isFinite(olderThanDays)
      ? { gte: dateAtDayOffset(olderThanDays) }
      : {}),
  };
  return { stock_received_at: dateRange };
}

/** The requested report day; today when none is given. A day that has not come yet has no stock. */
function reportAsOf(asOf: string | undefined): { day: string; past: boolean } {
  const today = reportIsoDay(new Date());
  if (asOf === undefined) return { day: today, past: false };
  const date = new Date(`${asOf}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(asOf) ||
    Number.isNaN(date.valueOf()) ||
    date.toISOString().slice(0, 10) !== asOf
  ) {
    throw new BadRequestException({
      code: 'VEHICLE_STOCK_AS_OF_INVALID',
      message: 'asOf must be a valid ISO date',
    });
  }
  if (asOf > today) {
    throw new BadRequestException({
      code: 'VEHICLE_STOCK_AS_OF_IN_FUTURE',
      message: 'asOf must not be in the future',
    });
  }
  return { day: asOf, past: asOf < today };
}

function validatePeriod(from: string, to: string) {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);
  const isCalendarDate = (value: string, date: Date) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.valueOf()) &&
    date.toISOString().slice(0, 10) === value;
  if (!isCalendarDate(from, start) || !isCalendarDate(to, end) || start > end) {
    throw new BadRequestException({
      code: 'VEHICLE_REPORT_PERIOD_INVALID',
      message: 'from and to must be valid ISO dates with from <= to',
    });
  }
  return { start, end };
}

/** Inclusive stock-in window for MCP. Both bounds or neither, as ISO dates. */
function stockReceivedWindow(
  from?: string,
  to?: string,
): Prisma.VehicleWhereInput {
  if (from === undefined && to === undefined) return {};
  if (from === undefined || to === undefined) {
    throw new BadRequestException({
      code: 'VEHICLE_REPORT_PERIOD_INCOMPLETE',
      message: 'from and to must be given together',
    });
  }
  const { start, end } = validatePeriod(from, to);
  return { AND: [{ stock_received_at: { gte: start, lte: end } }] };
}

/** Plain equality for one site keeps the single-site queries unchanged. */
type SiteFilter = string | { in: string[] };

function siteFilter(siteIds: string[]): SiteFilter {
  return siteIds.length === 1 ? siteIds[0] : { in: siteIds };
}

function ageOrderBy(
  sort?: ReportSort<AgeReportSortField>,
): Prisma.VehicleOrderByWithRelationInput[] {
  const tieBreak = { id: 'asc' as const };
  // Longer in stock means an earlier stock-in date, so the direction flips.
  const receivedDirection = sort?.direction === 'asc' ? 'desc' : 'asc';
  return [
    { stock_received_at: { sort: receivedDirection, nulls: 'last' } },
    tieBreak,
  ];
}

function marginOrderBy(
  sort?: ReportSort<MarginReportSortField>,
): Prisma.VehicleSaleOrderByWithRelationInput[] {
  const dateDirection =
    sort?.field === 'invoice_date' ? sort.direction : 'desc';
  return [
    { invoice: { date: dateDirection } },
    { createdAt: 'desc' },
    { id: 'asc' },
  ];
}

function marginSortValue(
  field: MarginReportSortField,
  date: Date | undefined,
  margin: Prisma.Decimal | null,
  net: Prisma.Decimal | undefined,
): Prisma.Decimal | null {
  if (field === 'invoice_date') {
    return date ? new Prisma.Decimal(date.getTime()) : null;
  }
  if (field === 'gross_margin_eur') return margin;
  return margin && net ? averagePercentValue(margin, net) : null;
}

function asDecimal(value: Prisma.Decimal | null | undefined): Prisma.Decimal {
  return value ?? new Prisma.Decimal(0);
}

function averageDifference(
  first: Prisma.Decimal | null | undefined,
  second: Prisma.Decimal | null | undefined,
): string | null {
  if (
    first === null ||
    first === undefined ||
    second === null ||
    second === undefined
  ) {
    return null;
  }
  return first.sub(second).toDecimalPlaces(2).toFixed(2);
}

function averagePercentValue(
  margin: Prisma.Decimal,
  salePrice: Prisma.Decimal,
): Prisma.Decimal | null {
  if (salePrice.isZero()) return null;
  return calculateMarginPercent(margin, salePrice);
}

function averageOf(
  total: Prisma.Decimal,
  count: number,
): Prisma.Decimal | null {
  return count > 0 ? total.div(count) : null;
}

function averagePercent(
  margin: Prisma.Decimal,
  salePrice: Prisma.Decimal,
): string | null {
  // Credits can outweigh the sales of a period; a percentage of a negative revenue says nothing.
  if (salePrice.lte(0)) return null;
  return calculateMarginPercent(margin, salePrice).toFixed(2);
}

type AskingFiguresVehicle = {
  inventory_role: VehicleInventoryRole | null;
  tax_scheme: VehicleTaxScheme | null;
  stock_cost_basis: Prisma.Decimal | null;
  stock_received_at: Date | null;
  ledger_entries: Parameters<typeof taxPurchasePrice>[0];
  sales: { sale_price: Prisma.Decimal }[];
  purchases: {
    tax_basis: VehiclePurchaseTaxBasis | null;
    listings: {
      price_gross_eur: Prisma.Decimal | null;
      vat_display: VehicleListingVatDisplay | null;
    }[];
  }[];
};

/** Asking price (listing of the current cycle, else draft) and the calculated profit at that price. */
function askingFigures(
  vehicle: AskingFiguresVehicle,
  vatRate: Prisma.Decimal | undefined,
) {
  const listing = vehicle.purchases[0]?.listings[0];
  const asking = pickAskingPrice(
    listing?.price_gross_eur,
    vehicle.sales[0]?.sale_price,
  );
  const marginTaxed =
    (!isNewOrDemo(vehicle.inventory_role) &&
      vehicle.tax_scheme === VehicleTaxScheme.MARGIN) ||
    (vehicle.tax_scheme === null &&
      asking?.source === 'LISTING' &&
      listing?.vat_display === VehicleListingVatDisplay.MARGIN);
  const profit =
    asking && vehicle.stock_cost_basis && vatRate
      ? calculateAskingProfit(
          asking.price,
          // Net against net: shown input VAT is no cost (AUT-3579).
          vehicle.stock_cost_basis.sub(
            deductibleInputVat(
              taxPurchasePrice(vehicle.ledger_entries),
              vehicle.purchases[0]?.tax_basis,
              vatRate,
            ),
          ),
          taxPurchasePrice(vehicle.ledger_entries),
          marginTaxed,
          vatRate,
        )
      : null;
  return { asking, profit };
}

/** Listing of the current purchase cycle; its price is the asking price shown in the report. */
function currentListingSelect(tenantId: string, siteId: SiteFilter) {
  return {
    where: { tenant_id: tenantId, status: VehiclePurchaseStatus.RECEIVED },
    orderBy: [{ received_at: 'desc' }, { createdAt: 'desc' }],
    take: 1,
    select: {
      tax_basis: true,
      acquisition_kind: true,
      purchase_price: true,
      listings: {
        where: {
          tenant_id: tenantId,
          site_id: siteId,
          price_gross_eur: { not: null },
        },
        take: 1,
        select: { price_gross_eur: true, vat_display: true },
      },
    },
  } satisfies Prisma.Vehicle$purchasesArgs;
}

@Injectable()
export class VehicleStockReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /**
   * The sites a report covers: the active site by default, one authorized site, or
   * (`ALL`) every site the caller is authorized for. Never a site outside that list.
   */
  private async resolveReportSiteIds(siteId?: string): Promise<string[]> {
    if (siteId === undefined) {
      return [await this.siteContext.getSiteId()];
    }
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    if (siteId === ALL_REPORT_SITES) return authorizedSiteIds;
    if (!authorizedSiteIds.includes(siteId)) {
      throw new NotFoundException({
        code: 'VEHICLE_REPORT_SITE_NOT_FOUND',
        message: 'Vehicle stock report site not found',
      });
    }
    return [siteId];
  }

  /**
   * The companies with sales or minus rows in scope, so a sale still counts for the company of
   * its invoice after the site moved to another one.
   */
  private async marginCompanies(
    companies: ReportCompanies,
    siteIds: readonly string[],
    invoiceWhere: Prisma.InvoiceWhereInput,
    saleRelationWhere: Prisma.VehicleSaleWhereInput,
    credits: readonly MarginCreditEntry[],
  ): Promise<ReportCompany[]> {
    // One company only: nothing to tell apart, and no further query.
    if (!companies.hasSeveral) return [];
    const invoiced = await this.prisma.invoice.groupBy({
      by: ['legal_entity_id', 'site_id'],
      where: { ...invoiceWhere, vehicle_sale: { is: saleRelationWhere } },
    });
    return companies.list(siteIds, [
      ...invoiced.map(
        (row) => row.legal_entity_id ?? companies.ofSite(row.site_id),
      ),
      ...credits.map((entry) => creditCompanyId(companies, entry)),
    ]);
  }

  /** Page ids ordered by the latest draft sale price; vehicles without a draft sort last. */
  private async askingPricePageIds(
    where: Prisma.VehicleWhereInput,
    siteId: SiteFilter,
    sort: ReportSort<AgeReportSortField>,
    skip: number,
    limit: number,
  ): Promise<string[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicles = await this.prisma.vehicle.findMany({
      where,
      select: {
        id: true,
        sales: {
          where: {
            tenant_id: tenantId,
            site_id: siteId,
            status: VehicleSaleStatus.DRAFT,
          },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { sale_price: true },
        },
        purchases: currentListingSelect(tenantId, siteId),
      },
    });
    return pageIdsByValue(
      vehicles.map((vehicle) => ({
        id: vehicle.id,
        value:
          pickAskingPrice(
            vehicle.purchases[0]?.listings[0]?.price_gross_eur,
            vehicle.sales[0]?.sale_price,
          )?.price ?? null,
      })),
      sort.direction,
      skip,
      limit,
    );
  }

  /** Page ids ordered by the known cost basis; vehicles without one sort last. */
  private async costBasisPageIds(
    where: Prisma.VehicleWhereInput,
    siteId: SiteFilter,
    sort: ReportSort<AgeReportSortField>,
    skip: number,
    limit: number,
  ): Promise<string[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicles = await this.prisma.vehicle.findMany({
      where,
      select: {
        id: true,
        stock_cost_basis: true,
        purchases: currentListingSelect(tenantId, siteId),
      },
    });
    return pageIdsByValue(
      vehicles.map((vehicle) => ({
        id: vehicle.id,
        value: knownCostBasis(vehicle),
      })),
      sort.direction,
      skip,
      limit,
    );
  }

  /** Ids of the requested page for the sorts the database cannot order by. */
  private async computedSortPageIds(
    where: Prisma.VehicleWhereInput,
    siteId: SiteFilter,
    sort: ReportSort<AgeReportSortField> | undefined,
    skip: number,
    limit: number,
  ): Promise<string[] | undefined> {
    if (sort?.field === 'asking_price') {
      return this.askingPricePageIds(where, siteId, sort, skip, limit);
    }
    if (sort?.field === 'cost_basis') {
      return this.costBasisPageIds(where, siteId, sort, skip, limit);
    }
    return undefined;
  }

  /**
   * Row ids of one page over the sales and the credit minus rows, ordered by date or gross margin;
   * unknown values sort last. Sales use their sale id, credit rows their credit note id.
   */
  private async marginPageIds(
    where: Prisma.VehicleSaleWhereInput,
    tenantId: string,
    siteId: SiteFilter,
    credits: readonly MarginCreditEntry[],
    sort: ReportSort<MarginReportSortField>,
    skip: number,
    limit: number,
  ): Promise<string[]> {
    const sales = await this.prisma.vehicleSale.findMany({
      where: { AND: [where], tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        cost_basis_snapshot: true,
        invoice: {
          select: { date: true, total_net: true, non_revenue_total: true },
        },
      },
    });
    return pageIdsByValue(
      [
        ...sales.map((sale) => {
          const cost = sale.cost_basis_snapshot;
          const net = sale.invoice ? revenueNet(sale.invoice) : undefined;
          const margin = cost && net ? calculateGrossMargin(net, cost) : null;
          return {
            id: sale.id,
            value: marginSortValue(sort.field, sale.invoice?.date, margin, net),
          };
        }),
        ...credits.map((entry) => ({
          id: entry.id,
          value: marginSortValue(
            sort.field,
            entry.note.date,
            creditEntryMargin(entry),
            // A minus row shows no percentage.
            undefined,
          ),
        })),
      ],
      sort.direction,
      skip,
      limit,
    );
  }

  /** AUT-3608: the stock of a past day comes from the ledger, not from the vehicles' current state. */
  private async pastStockAge(
    params: VehicleStockAgeReportParams,
    asOf: string,
  ) {
    const window = pageWindow(params.page, params.limit, params.offset);
    const tenantId = await this.tenantContext.getTenantId();
    const companies = await loadReportCompanies(this.prisma, tenantId);
    const reportSiteIds = await this.resolveReportSiteIds(params.siteId);
    const { total, ...report } = await stockAgeAsOf(this.prisma, {
      tenantId,
      companies,
      reportSiteIds,
      legalEntityId: params.legalEntityId,
      siteIds: companySiteIds(companies, reportSiteIds, params.legalEntityId),
      authorizedSiteIds: await this.siteContext.listAuthorizedSiteIds(),
      asOf,
      dealerRoles: DEALER_ROLES,
      inventory_role: params.inventory_role,
      stock_status: params.stock_status,
      bucket: params.bucket,
      sort: params.sort,
      q: params.q,
      missing_cost: params.missing_cost,
      window,
    });
    return {
      ...report,
      meta: paginationMeta(total, window.page, window.limit),
    };
  }

  async stockAge(params: VehicleStockAgeReportParams) {
    const reportDate = reportAsOf(params.asOf);
    return reportDate.past
      ? this.pastStockAge(params, reportDate.day)
      : this.liveStockAge(params, reportDate.day);
  }

  private async liveStockAge(
    params: VehicleStockAgeReportParams,
    today: string,
  ) {
    const tenantId = await this.tenantContext.getTenantId();
    const companies = await loadReportCompanies(this.prisma, tenantId);
    const reportSiteIds = await this.resolveReportSiteIds(params.siteId);
    const siteIds = companySiteIds(
      companies,
      reportSiteIds,
      params.legalEntityId,
    );
    const siteId = siteFilter(siteIds);
    const { page, limit, skip } = pageWindow(
      params.page,
      params.limit,
      params.offset,
    );
    const searchValues = await loadStockSearchValues(this.prisma, params.q, {
      tenant_id: tenantId,
      site_id: siteId,
      inventory_role: { in: [...DEALER_ROLES] },
    });
    const filterWhere: Prisma.VehicleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      inventory_role: { in: [...DEALER_ROLES] },
      stock_status: { not: VehicleStockStatus.SOLD },
      ...(params.inventory_role
        ? { inventory_role: params.inventory_role }
        : {}),
      ...(params.stock_status ? { stock_status: params.stock_status } : {}),
      ...stockReceivedWindow(params.stockReceivedFrom, params.stockReceivedTo),
      ...stockVehicleSearchWhere(params.q, searchValues),
    };
    const missingCost = missingCostWhere(tenantId);
    // Nested, not spread: the search has its own AND.
    const baseWhere: Prisma.VehicleWhereInput = params.missing_cost
      ? { tenant_id: tenantId, AND: [filterWhere, missingCost] }
      : filterWhere;
    const where: Prisma.VehicleWhereInput = {
      ...baseWhere,
      ...stockDateFilter(params.bucket),
    };
    const agedWhere: Prisma.VehicleWhereInput = {
      ...baseWhere,
      stock_received_at: { lt: dateAtDayOffset(90) },
    };
    const bucketNames = [
      '0_30',
      '31_60',
      '61_90',
      '91_180',
      'over_180',
      'missing_date',
    ] as const;
    const sort = parseReportSort(params.sort, AGE_REPORT_SORT_FIELDS);
    const pageIds = await this.computedSortPageIds(
      where,
      siteId,
      sort,
      skip,
      limit,
    );
    const [
      foundVehicles,
      total,
      summary,
      bucketCountEntries,
      totalsAggregate,
      totalsOver90,
      totalsDates,
      missingCostCount,
    ] = await Promise.all([
      this.prisma.vehicle.findMany({
        where: pageIds ? { AND: [where, { id: { in: pageIds } }] } : where,
        include: {
          location: { select: { id: true, name: true, site_id: true } },
          sales: {
            where: {
              tenant_id: tenantId,
              site_id: siteId,
              status: VehicleSaleStatus.DRAFT,
            },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: { sale_price: true },
          },
          purchases: currentListingSelect(tenantId, siteId),
          ledger_entries: { where: { tenant_id: tenantId } },
        },
        orderBy: ageOrderBy(sort),
        ...(pageIds ? {} : { skip, take: limit }),
      }),
      this.prisma.vehicle.count({ where }),
      this.prisma.vehicle.aggregate({
        where: agedWhere,
        _count: { id: true },
        _sum: { stock_cost_basis: true },
      }),
      Promise.all(
        bucketNames.map(
          async (bucket) =>
            [
              bucket,
              await this.prisma.vehicle.count({
                where: { ...baseWhere, ...stockDateFilter(bucket) },
              }),
            ] as const,
        ),
      ),
      this.prisma.vehicle.aggregate({
        where,
        _count: { id: true },
        _sum: { stock_cost_basis: true },
      }),
      this.prisma.vehicle.aggregate({
        where: {
          AND: [where, { stock_received_at: { lt: dateAtDayOffset(90) } }],
        },
        _count: { id: true },
        _sum: { stock_cost_basis: true },
      }),
      this.prisma.vehicle.findMany({
        where,
        select: {
          stock_received_at: true,
          site_id: true,
          stock_cost_basis: true,
        },
      }),
      this.prisma.vehicle.count({ where: { AND: [where, missingCost] } }),
    ]);
    const vehicles = pageIds
      ? reorderByIds(foundVehicles, pageIds)
      : foundVehicles;
    const bucketCounts = Object.fromEntries(bucketCountEntries) as Record<
      (typeof bucketNames)[number],
      number
    >;
    const vatRates = await loadSiteVatRates(this.prisma, tenantId, siteIds);
    const asOf = new Date();
    let profitTotal = new Prisma.Decimal(0);
    // The sites in the report decide, before a company filter narrows them.
    const siteCompanies = companies.list(reportSiteIds);
    const data = vehicles.map((vehicle) => {
      const age = daysInStock(vehicle.stock_received_at, asOf);
      const costBasis = knownCostBasis(vehicle);
      const { asking, profit } = askingFigures(
        { ...vehicle, stock_cost_basis: costBasis },
        vatRates.get(vehicle.site_id),
      );
      if (profit) profitTotal = profitTotal.add(profit);
      return {
        id: vehicle.id,
        make: vehicle.make,
        model: vehicle.model,
        year: vehicle.year,
        vin: vehicle.vin,
        plate: vehicle.plate,
        inventory_role: vehicle.inventory_role,
        stock_status: vehicle.stock_status,
        days_in_stock: age,
        missing_stock_in_date: vehicle.stock_received_at === null,
        stock_in_date: vehicle.stock_received_at?.toISOString() ?? null,
        age_bucket: stockAgeBucket(age),
        cost_basis: costBasis?.toFixed(2) ?? null,
        asking_price: asking?.price.toFixed(2) ?? null,
        asking_price_source: asking?.source ?? null,
        calculated_profit: profit?.toFixed(2) ?? null,
        location: vehicle.location?.name ?? null,
        site_id: vehicle.site_id,
        company_name: companyName(
          siteCompanies,
          companies.ofSite(vehicle.site_id),
        ),
      };
    });
    const companyList = siteCompanies.filter(
      (company) => !params.legalEntityId || company.id === params.legalEntityId,
    );
    const totalCount = totalsAggregate._count.id;
    const over90Count = totalsOver90._count.id;
    return {
      as_of: today,
      data,
      meta: paginationMeta(total, page, limit),
      summary: {
        over_90_count: summary._count.id,
        over_90_cost_basis: asDecimal(summary._sum.stock_cost_basis).toFixed(2),
        bucket_counts: bucketCounts,
        page_calculated_profit_total: profitTotal.toFixed(2),
        totals: {
          count: totalCount,
          cost_basis: asDecimal(totalsAggregate._sum.stock_cost_basis).toFixed(
            2,
          ),
          missing_cost_count: missingCostCount,
          average_days_in_stock: averageDaysInStock(
            totalsDates.map((row) => row.stock_received_at),
            asOf,
          ),
          over_90_count: over90Count,
          over_90_cost_basis: asDecimal(
            totalsOver90._sum.stock_cost_basis,
          ).toFixed(2),
          over_90_share_percent:
            totalCount === 0
              ? null
              : Math.round((over90Count / totalCount) * 1000) / 10,
        },
        ...(companyList.length > 0
          ? {
              by_company: ageTotalsByCompany(
                companies,
                companyList,
                totalsDates,
                dateAtDayOffset(90),
              ),
            }
          : {}),
      },
    };
  }

  /** Sales and credit entries of a margin period; shared by the margin and gross profit reports. */
  private async marginScope(
    tenantId: string,
    siteId: SiteFilter,
    start: Date,
    end: Date,
    sellerWhere: Prisma.VehicleSaleWhereInput,
  ) {
    const periodInvoiceWhere: Prisma.InvoiceWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      // A vehicle sale paid in full by bank transfer moves FINALIZED -> PAID (AUT-1078).
      status: { in: [InvoiceStatus.FINALIZED, InvoiceStatus.PAID] },
      date: { gte: start, lte: end },
    };
    const saleRelationWhere: Prisma.VehicleSaleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: { in: REPORTED_SALE_STATUSES },
      vehicle: { tenant_id: tenantId },
      ...sellerWhere,
    };
    // AUT-3607: a credit note counts in the period of its own date, as a minus row; the sale stays.
    // AUT-2954: a reversed note keeps its minus row; its reversal adds a plus row in its own month.
    const loadCreditNotes = (dated: Prisma.CreditNoteWhereInput) =>
      this.prisma.creditNote.findMany({
        where: {
          ...dated,
          tenant_id: tenantId,
          site_id: siteId,
          original_invoice: {
            is: {
              tenant_id: tenantId,
              site_id: siteId,
              status: periodInvoiceWhere.status,
              vehicle_sale: { is: saleRelationWhere },
            },
          },
        },
        select: marginCreditNoteSelect(tenantId),
      });
    const [creditNotes, reversals] = await Promise.all([
      loadCreditNotes({
        status: {
          in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
        },
        date: { gte: start, lte: end },
      }),
      loadCreditNotes({
        status: CreditNoteStatus.REVERSED,
        reversal_date: { gte: start, lte: end },
      }),
    ]);
    const corrections = await this.prisma.vehicleLedgerEntry.findMany({
      where: {
        tenant_id: tenantId,
        entry_type: VehicleLedgerEntryType.COST_OF_SALE_CORRECTION,
        posting_date: { gte: start, lte: end },
        vehicle_sale: {
          is: {
            ...saleRelationWhere,
            cost_basis_snapshot: { not: null },
            invoice: {
              is: {
                tenant_id: tenantId,
                site_id: siteId,
                status: periodInvoiceWhere.status,
              },
            },
          },
        },
      },
      select: billCorrectionSelect(tenantId),
    });
    const credits: MarginCreditEntry[] = [
      ...creditNotes.map(toCreditEntry),
      ...reversals.map(toReversalEntry),
      ...corrections.map(toBillCorrectionEntry),
    ];
    return { periodInvoiceWhere, saleRelationWhere, credits };
  }

  /**
   * AUT-4519: cost and gross margin of the margin report for authorized sites, plus the cost behind
   * each document (invoice id, or `kind:credit note id`); null = no cost basis on the sale.
   */
  async marginFigures(siteIds: string[], from: string, to: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = siteFilter(siteIds);
    const { start, end } = validatePeriod(from, to);
    const { periodInvoiceWhere, saleRelationWhere, credits } =
      await this.marginScope(tenantId, siteId, start, end, {});
    const [summary, sales] = await Promise.all([
      this.marginSummary(
        tenantId,
        siteId,
        periodInvoiceWhere,
        undefined,
        credits,
        {},
      ),
      this.prisma.vehicleSale.findMany({
        where: {
          ...saleRelationWhere,
          site_id: siteId,
          invoice: { is: periodInvoiceWhere },
        },
        select: {
          cost_basis_snapshot: true,
          invoice: { select: { id: true } },
        },
      }),
    ]);
    const costByDocument = new Map<string, Prisma.Decimal | null>([
      ...sales.map((sale): [string, Prisma.Decimal | null] => [
        `invoice:${sale.invoice?.id}`,
        sale.cost_basis_snapshot,
      ]),
      ...credits.map((entry): [string, Prisma.Decimal | null] => [
        `${entry.reversal ? 'credit_note_reversal' : 'credit_note'}:${entry.note.id}`,
        entry.cost,
      ]),
    ]);
    return {
      grossMargin: new Prisma.Decimal(summary.gross_margin_total),
      cost: new Prisma.Decimal(summary.cost_basis_total),
      costByDocument,
    };
  }

  async margin(params: VehicleStockMarginReportParams) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.resolveReportSiteIds(params.siteId);
    const siteId = siteFilter(siteIds);
    const { start, end } = validatePeriod(params.from, params.to);
    const { page, limit, skip } = pageWindow(
      params.page,
      params.limit,
      params.offset,
    );
    const sellerWhere: Prisma.VehicleSaleWhereInput = params.sellerEmployeeId
      ? { seller_employee_id: params.sellerEmployeeId }
      : {};
    const companies = await loadReportCompanies(this.prisma, tenantId);
    const scope = await this.marginScope(
      tenantId,
      siteId,
      start,
      end,
      sellerWhere,
    );
    const { saleRelationWhere } = scope;
    const { legalEntityId } = params;
    const periodInvoiceWhere: Prisma.InvoiceWhereInput = {
      ...scope.periodInvoiceWhere,
      ...(legalEntityId ? invoiceCompanyWhere(legalEntityId) : {}),
    };
    const credits = legalEntityId
      ? scope.credits.filter(
          (entry) => creditCompanyId(companies, entry) === legalEntityId,
        )
      : scope.credits;
    const saleWhere: Prisma.VehicleSaleWhereInput = {
      ...saleRelationWhere,
      site_id: siteId,
      invoice: { is: periodInvoiceWhere },
    };
    const sort = parseReportSort(params.sort, MARGIN_REPORT_SORT_FIELDS);
    // With minus rows the page spans two sources, so the ids are ordered here instead of in Prisma.
    const pageIds =
      credits.length > 0 || (sort && sort.field !== 'invoice_date')
        ? await this.marginPageIds(
            saleWhere,
            tenantId,
            siteId,
            credits,
            sort ?? { field: 'invoice_date', direction: 'desc' },
            skip,
            limit,
          )
        : undefined;
    // AUT-3579: margin-scheme and standard-VAT sales are totalled apart.
    const byTaxScheme = Object.fromEntries(
      await Promise.all(
        [InvoiceTaxMode.MARGIN_SCHEME, InvoiceTaxMode.STANDARD].map(
          async (mode) => [
            mode === InvoiceTaxMode.STANDARD ? 'STANDARD' : 'MARGIN',
            await this.marginSummary(
              tenantId,
              siteId,
              { ...periodInvoiceWhere, tax_mode: mode },
              undefined,
              credits.filter(
                (entry) => entry.note.original_invoice.tax_mode === mode,
              ),
              sellerWhere,
            ),
          ],
        ),
      ),
    ) as Record<'MARGIN' | 'STANDARD', MarginSummary>;
    const [foundSales, summary, bySeller, ...roleSummaries] = await Promise.all(
      [
        this.prisma.vehicleSale.findMany({
          where: {
            ...saleWhere,
            site_id: siteId,
            ...(pageIds ? { id: { in: pageIds } } : {}),
          },
          include: {
            invoice: {
              select: {
                id: true,
                invoice_number: true,
                date: true,
                total_net: true,
                non_revenue_total: true,
                tax_mode: true,
                legal_entity_id: true,
              },
            },
            vehicle: {
              select: { id: true, make: true, model: true, year: true },
            },
            customer: {
              select: { company_name: true, first_name: true, last_name: true },
            },
            seller_employee: { select: { name: true } },
          },
          orderBy: marginOrderBy(sort),
          ...(pageIds ? {} : { skip, take: limit }),
        }),
        this.marginSummary(
          tenantId,
          siteId,
          periodInvoiceWhere,
          undefined,
          credits,
          sellerWhere,
        ),
        this.sellerSummary(tenantId, siteId, saleWhere, credits),
        ...MARGIN_ROLE_KEYS.map((key) =>
          this.marginSummary(
            tenantId,
            siteId,
            periodInvoiceWhere,
            key === 'UNKNOWN' ? null : key,
            credits,
            sellerWhere,
          ),
        ),
      ],
    );
    const companyList = await this.marginCompanies(
      companies,
      siteIds,
      periodInvoiceWhere,
      saleRelationWhere,
      credits,
    );
    const byCompany = await Promise.all(
      companyList
        .filter((company) => !legalEntityId || company.id === legalEntityId)
        .map(async (company) => ({
          legal_entity_id: company.id,
          name: company.name,
          ...(await this.marginSummary(
            tenantId,
            siteId,
            { ...periodInvoiceWhere, ...invoiceCompanyWhere(company.id) },
            undefined,
            credits.filter(
              (entry) => creditCompanyId(companies, entry) === company.id,
            ),
            sellerWhere,
          )),
        })),
    );
    const byInventoryRole = Object.fromEntries(
      MARGIN_ROLE_KEYS.map((key, index) => [key, roleSummaries[index]]),
    );
    const saleRows = foundSales.map((sale) => ({
      ...toSaleRow(sale),
      company_name: companyName(
        companyList,
        sale.invoice?.legal_entity_id ?? companies.ofSite(sale.site_id),
      ),
    }));
    const rows = pageIds
      ? reorderByIds(
          [
            ...saleRows.map((row) => ({ id: row.id, row })),
            ...credits.map((entry) => ({
              id: entry.id,
              row: {
                ...toCreditReportRow(entry),
                company_name: companyName(
                  companyList,
                  creditCompanyId(companies, entry),
                ),
              },
            })),
          ],
          pageIds,
        ).map((item) => item.row)
      : saleRows;
    const rowCount = summary.count - sumCreditEntries(credits).count;
    return {
      data: rows,
      meta: paginationMeta(rowCount + credits.length, page, limit),
      totals: {
        ...summary,
        by_inventory_role: byInventoryRole,
        by_seller: bySeller,
        by_tax_scheme: byTaxScheme,
        ...(byCompany.length > 0 ? { by_company: byCompany } : {}),
      },
    };
  }

  /** Count, net proceeds and gross margin per seller over every sale in scope (not just the page). */
  private async sellerSummary(
    tenantId: string,
    siteId: SiteFilter,
    saleWhere: Prisma.VehicleSaleWhereInput,
    credits: readonly MarginCreditEntry[],
  ) {
    const sales = await this.prisma.vehicleSale.findMany({
      where: { AND: [saleWhere], tenant_id: tenantId, site_id: siteId },
      select: {
        seller_employee_id: true,
        cost_basis_snapshot: true,
        seller_employee: { select: { name: true } },
        invoice: { select: { total_net: true, non_revenue_total: true } },
      },
    });
    return summarizeBySeller([
      ...sales.flatMap((sale) =>
        sale.invoice ? [{ ...sale, net: revenueNet(sale.invoice) }] : [],
      ),
      ...credits.map((entry) => ({
        seller_employee_id: entry.sale.seller_employee_id,
        seller_employee: entry.sale.seller_employee,
        cost_basis_snapshot: entry.cost,
        net: entry.net,
        count: entry.count,
      })),
    ]);
  }

  /** Margin figures of the invoiced sales in scope; `role` narrows to one role snapshot (null = unknown). */
  async marginSummary(
    tenantId: string,
    siteId: SiteFilter,
    invoiceWhere: Prisma.InvoiceWhereInput,
    role: VehicleInventoryRole | null | undefined,
    creditEntries: readonly MarginCreditEntry[],
    sellerWhere: Prisma.VehicleSaleWhereInput,
  ) {
    const credits = sumCreditEntries(creditEntries, role);
    const roleWhere: Prisma.VehicleSaleWhereInput =
      role === undefined ? {} : { inventory_role_snapshot: role };
    const saleRelationWhere: Prisma.VehicleSaleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: { in: REPORTED_SALE_STATUSES },
      vehicle: { tenant_id: tenantId },
      ...roleWhere,
      ...sellerWhere,
    };
    const saleWhere: Prisma.VehicleSaleWhereInput = {
      ...saleRelationWhere,
      invoice: { is: invoiceWhere },
    };
    const invoiceWithSnapshotWhere: Prisma.InvoiceWhereInput = {
      ...invoiceWhere,
      vehicle_sale: {
        is: { ...saleRelationWhere, cost_basis_snapshot: { not: null } },
      },
    };
    const [count, knownSnapshotCount, saleTotals, invoiceTotals, withSnapshot] =
      await Promise.all([
        this.prisma.vehicleSale.count({ where: saleWhere }),
        this.prisma.vehicleSale.count({
          where: {
            ...saleWhere,
            tenant_id: tenantId,
            site_id: siteId,
            cost_basis_snapshot: { not: null },
          },
        }),
        this.prisma.vehicleSale.aggregate({
          where: saleWhere,
          _sum: { cost_basis_snapshot: true, days_to_sell_snapshot: true },
          _count: { days_to_sell_snapshot: true },
        }),
        this.prisma.invoice.aggregate({
          where: {
            ...invoiceWhere,
            vehicle_sale: { is: saleRelationWhere },
          },
          _count: { _all: true },
          _sum: { total_net: true, non_revenue_total: true },
        }),
        this.prisma.invoice.aggregate({
          where: invoiceWithSnapshotWhere,
          _count: { _all: true },
          _sum: { total_net: true, non_revenue_total: true },
        }),
      ]);
    const soldCount = count + credits.count;
    const knownCount = knownSnapshotCount + credits.known;
    const costTotal = asDecimal(saleTotals._sum.cost_basis_snapshot).add(
      credits.cost,
    );
    // Money paid for the customer is in the stored totals but is no revenue (AUT-4550).
    const netTotal = asDecimal(withSnapshot._sum.total_net)
      .sub(asDecimal(withSnapshot._sum.non_revenue_total))
      .add(credits.netKnown);
    const costAverage = averageOf(costTotal, knownCount);
    const salePriceTotal = asDecimal(invoiceTotals._sum.total_net)
      .sub(asDecimal(invoiceTotals._sum.non_revenue_total))
      .add(credits.net);
    const daysAverage = averageOf(
      new Prisma.Decimal(
        (saleTotals._sum.days_to_sell_snapshot ?? 0) + credits.days,
      ),
      (saleTotals._count?.days_to_sell_snapshot ?? 0) + credits.daysCount,
    );
    const grossMarginTotal = netTotal.sub(costTotal);
    return {
      count: soldCount,
      gross_margin_total: grossMarginTotal.toFixed(2),
      gross_margin_average: averageDifference(
        averageOf(netTotal, knownCount),
        costAverage,
      ),
      gross_margin_percent_average: averagePercent(grossMarginTotal, netTotal),
      sale_price_total: salePriceTotal.toFixed(2),
      sale_price_average:
        averageOf(
          salePriceTotal,
          (invoiceTotals._count?._all ?? 0) + credits.count,
        )?.toFixed(2) ?? null,
      cost_basis_total: costTotal.toFixed(2),
      cost_basis_average: costAverage?.toFixed(2) ?? null,
      days_to_sell_average: daysAverage?.toFixed(2) ?? null,
      gross_margin_known_count: knownCount,
      gross_margin_unknown_count: soldCount - knownCount,
    };
  }
}

type MarginSummary = Awaited<
  ReturnType<VehicleStockReportsService['marginSummary']>
>;

type SaleRowSource = Prisma.VehicleSaleGetPayload<{
  include: {
    invoice: {
      select: {
        id: true;
        invoice_number: true;
        date: true;
        total_net: true;
        non_revenue_total: true;
        tax_mode: true;
        legal_entity_id: true;
      };
    };
    vehicle: { select: { id: true; make: true; model: true; year: true } };
    customer: {
      select: { company_name: true; first_name: true; last_name: true };
    };
    seller_employee: { select: { name: true } };
  };
}>;

/** The columns a sale row and its credit minus rows share. */
function rowIdentity(
  sale: Pick<
    SaleRowSource,
    | 'id'
    | 'sale_number'
    | 'vehicle_id'
    | 'customer'
    | 'vehicle'
    | 'inventory_role_snapshot'
    | 'site_id'
    | 'seller_employee_id'
    | 'seller_employee'
  >,
) {
  return {
    id: sale.id,
    sale_number: sale.sale_number,
    vehicle_id: sale.vehicle_id,
    buyer_name: buyerName(sale.customer),
    make: sale.vehicle.make,
    model: sale.vehicle.model,
    year: sale.vehicle.year,
    inventory_role: sale.inventory_role_snapshot,
    site_id: sale.site_id,
    seller_employee_id: sale.seller_employee_id,
    seller_name: sale.seller_employee?.name ?? null,
  };
}

function toSaleRow(sale: SaleRowSource) {
  const invoice = sale.invoice!;
  const cost = sale.cost_basis_snapshot;
  const net = revenueNet(invoice);
  const margin = cost ? calculateGrossMargin(net, cost) : null;
  return {
    ...rowIdentity(sale),
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.date.toISOString(),
    credit_note_id: null as string | null,
    credit_note_number: null as string | null,
    sale_price: net.toFixed(2),
    cost_basis_snapshot: cost?.toFixed(2) ?? null,
    gross_margin_eur: margin?.toFixed(2) ?? null,
    gross_margin_percent: margin ? averagePercent(margin, net) : null,
    days_to_sell: sale.days_to_sell_snapshot,
    margin_taxed: invoice.tax_mode === 'MARGIN_SCHEME',
  };
}

/** AUT-3607: "Gutschrift CN-… zu RE-…", dated and counted on the credit note's own day. */
function toCreditReportRow(
  entry: MarginCreditEntry,
): ReturnType<typeof toSaleRow> {
  const invoice = entry.note.original_invoice;
  const isCorrection = entry.billCorrection || entry.lateCost;
  return {
    ...rowIdentity(entry.sale),
    invoice_id: invoice.id,
    invoice_number: invoice.invoice_number,
    invoice_date: entry.note.date.toISOString(),
    credit_note_id: isCorrection ? null : entry.note.id,
    credit_note_number: isCorrection ? null : entry.note.credit_number,
    ...(entry.reversal ? { credit_note_reversal: true } : {}),
    ...(entry.billCorrection ? { supplier_bill_correction: true } : {}),
    ...(entry.lateCost ? { late_cost: true } : {}),
    sale_price: entry.net.toFixed(2),
    cost_basis_snapshot: entry.cost?.toFixed(2) ?? null,
    gross_margin_eur: creditEntryMargin(entry)?.toFixed(2) ?? null,
    gross_margin_percent: null,
    days_to_sell: null,
    margin_taxed: invoice.tax_mode === 'MARGIN_SCHEME',
  };
}

function buyerName(customer: {
  company_name: string | null;
  first_name: string;
  last_name: string;
}): string {
  const company = customer.company_name?.trim();
  if (company) return company;
  return `${customer.first_name} ${customer.last_name}`.trim();
}
