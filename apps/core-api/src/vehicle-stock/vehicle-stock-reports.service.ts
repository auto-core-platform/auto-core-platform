import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  InvoiceStatus,
  Prisma,
  VehicleInventoryRole,
  VehicleListingVatDisplay,
  VehiclePurchaseStatus,
  VehicleSaleStatus,
  VehicleStockStatus,
  VehicleTaxScheme,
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
  averageDaysInStock,
  stockAgeBucket,
} from './vehicle-stock-reports.math.js';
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

const DEALER_ROLES = [
  VehicleInventoryRole.USED,
  VehicleInventoryRole.NEW,
  VehicleInventoryRole.DEMO,
] as const;
/** Margin report buckets; UNKNOWN covers sales invoiced before the role snapshot existed. */
const MARGIN_ROLE_KEYS = ['USED', 'NEW', 'DEMO', 'UNKNOWN'] as const;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;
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
    throw new BadRequestException('page is too large for a safe report offset');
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

function validatePeriod(from: string, to: string) {
  const start = new Date(`${from}T00:00:00.000Z`);
  const end = new Date(`${to}T23:59:59.999Z`);
  const isCalendarDate = (value: string, date: Date) =>
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.valueOf()) &&
    date.toISOString().slice(0, 10) === value;
  if (!isCalendarDate(from, start) || !isCalendarDate(to, end) || start > end) {
    throw new BadRequestException(
      'from and to must be valid ISO dates with from <= to',
    );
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
    throw new BadRequestException('from and to must be given together');
  }
  const { start, end } = validatePeriod(from, to);
  return { AND: [{ stock_received_at: { gte: start, lte: end } }] };
}

/** Plain equality for one site keeps the single-site queries unchanged. */
type SiteFilter = string | { in: string[] };

function siteFilter(siteIds: string[]): SiteFilter {
  return siteIds.length === 1 ? siteIds[0] : { in: siteIds };
}

/** Strips whitespace and separators so "W 123-AB", "w123ab" and "W-123AB" are one key (same as the stock list). */
function compactSearchKey(term: string): string {
  return term.replace(/[\s.-]+/g, '');
}

/** Case-insensitive search in plate (via `plate_normalized`), VIN, make and model. */
function vehicleSearchFilter(q?: string): Prisma.VehicleWhereInput {
  const term = q?.trim();
  if (!term) return {};
  const compact = compactSearchKey(term);
  const contains = (value: string) => ({
    contains: value,
    mode: 'insensitive' as const,
  });
  return {
    OR: [
      ...(compact
        ? [{ plate_normalized: { contains: compact.toUpperCase() } }]
        : []),
      { vin: contains(term) },
      ...(compact && compact !== term ? [{ vin: contains(compact) }] : []),
      { make: contains(term) },
      { model: contains(term) },
    ],
  };
}

function ageOrderBy(
  sort?: ReportSort<AgeReportSortField>,
): Prisma.VehicleOrderByWithRelationInput[] {
  const tieBreak = { id: 'asc' as const };
  if (sort?.field === 'cost_basis') {
    return [
      { stock_cost_basis: { sort: sort.direction, nulls: 'last' } },
      tieBreak,
    ];
  }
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

interface CreditedInvoice {
  id: string;
  total_net: Prisma.Decimal;
  vehicle_sale: {
    cost_basis_snapshot: Prisma.Decimal | null;
    inventory_role_snapshot: VehicleInventoryRole | null;
  } | null;
  credit_notes: { total_net: Prisma.Decimal }[];
}

/**
 * Splits finalized credits into fully credited invoices (dropped) and partial credits (netted).
 * `role` limits the partial credits to sales with that role snapshot (null = unknown); undefined keeps all.
 */
function summarizeCredits(
  invoices: CreditedInvoice[],
  role?: VehicleInventoryRole | null,
) {
  const fullyCreditedIds: string[] = [];
  const partialById = new Map<string, Prisma.Decimal>();
  let partialAll = new Prisma.Decimal(0);
  let partialWithSnapshot = new Prisma.Decimal(0);
  for (const invoice of invoices) {
    const credited = invoice.credit_notes.reduce(
      (sum, note) => sum.add(note.total_net),
      new Prisma.Decimal(0),
    );
    if (credited.gte(invoice.total_net)) {
      fullyCreditedIds.push(invoice.id);
      continue;
    }
    if (
      role !== undefined &&
      (invoice.vehicle_sale?.inventory_role_snapshot ?? null) !== role
    ) {
      continue;
    }
    partialById.set(invoice.id, credited);
    partialAll = partialAll.add(credited);
    if (invoice.vehicle_sale?.cost_basis_snapshot != null) {
      partialWithSnapshot = partialWithSnapshot.add(credited);
    }
  }
  return { fullyCreditedIds, partialById, partialAll, partialWithSnapshot };
}

function averagePercent(
  margin: Prisma.Decimal,
  salePrice: Prisma.Decimal,
): string | null {
  if (salePrice.isZero()) return null;
  return calculateMarginPercent(margin, salePrice).toFixed(2);
}

type AskingFiguresVehicle = {
  tax_scheme: VehicleTaxScheme | null;
  stock_cost_basis: Prisma.Decimal | null;
  stock_received_at: Date | null;
  ledger_entries: Parameters<typeof taxPurchasePrice>[0];
  sales: { sale_price: Prisma.Decimal }[];
  purchases: {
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
    vehicle.tax_scheme === VehicleTaxScheme.MARGIN ||
    (vehicle.tax_scheme === null &&
      asking?.source === 'LISTING' &&
      listing?.vat_display === VehicleListingVatDisplay.MARGIN);
  const profit =
    asking && vehicle.stock_cost_basis && vatRate
      ? calculateAskingProfit(
          asking.price,
          vehicle.stock_cost_basis,
          taxPurchasePrice(vehicle.ledger_entries, vehicle.stock_received_at),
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
      throw new NotFoundException('Vehicle stock report site not found');
    }
    return [siteId];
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

  /** Page ids ordered by gross margin (EUR or %); sales with an unknown cost basis sort last. */
  private async marginPageIds(
    where: Prisma.VehicleSaleWhereInput,
    tenantId: string,
    siteId: SiteFilter,
    partialCredits: ReadonlyMap<string, Prisma.Decimal>,
    sort: ReportSort<MarginReportSortField>,
    skip: number,
    limit: number,
  ): Promise<string[]> {
    const sales = await this.prisma.vehicleSale.findMany({
      where: { AND: [where], tenant_id: tenantId, site_id: siteId },
      select: {
        id: true,
        cost_basis_snapshot: true,
        invoice: { select: { id: true, total_net: true } },
      },
    });
    return pageIdsByValue(
      sales.map((sale) => {
        const cost = sale.cost_basis_snapshot;
        const net = sale.invoice?.total_net.sub(
          partialCredits.get(sale.invoice.id) ?? 0,
        );
        const margin = cost && net ? calculateGrossMargin(net, cost) : null;
        const value =
          sort.field === 'gross_margin_percent' && margin && net
            ? averagePercentValue(margin, net)
            : margin;
        return { id: sale.id, value };
      }),
      sort.direction,
      skip,
      limit,
    );
  }

  async stockAge(params: VehicleStockAgeReportParams) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.resolveReportSiteIds(params.siteId);
    const siteId = siteFilter(siteIds);
    const { page, limit, skip } = pageWindow(
      params.page,
      params.limit,
      params.offset,
    );
    const baseWhere: Prisma.VehicleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      inventory_role: { in: [...DEALER_ROLES] },
      stock_status: { not: VehicleStockStatus.SOLD },
      ...(params.inventory_role
        ? { inventory_role: params.inventory_role }
        : {}),
      ...(params.stock_status ? { stock_status: params.stock_status } : {}),
      ...stockReceivedWindow(params.stockReceivedFrom, params.stockReceivedTo),
      ...vehicleSearchFilter(params.q),
    };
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
    const pageIds =
      sort?.field === 'asking_price'
        ? await this.askingPricePageIds(where, siteId, sort, skip, limit)
        : undefined;
    const [
      foundVehicles,
      total,
      summary,
      bucketCountEntries,
      totalsAggregate,
      totalsOver90,
      totalsDates,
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
        select: { stock_received_at: true },
      }),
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
    const data = vehicles.map((vehicle) => {
      const age = daysInStock(vehicle.stock_received_at, asOf);
      const { asking, profit } = askingFigures(
        vehicle,
        vatRates.get(vehicle.site_id ?? ''),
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
        cost_basis: asDecimal(vehicle.stock_cost_basis).toFixed(2),
        asking_price: asking?.price.toFixed(2) ?? null,
        asking_price_source: asking?.source ?? null,
        calculated_profit: profit?.toFixed(2) ?? null,
        location: vehicle.location?.name ?? null,
        site_id: vehicle.site_id,
      };
    });
    const totalCount = totalsAggregate._count.id;
    const over90Count = totalsOver90._count.id;
    return {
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
      },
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
    const periodInvoiceWhere: Prisma.InvoiceWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      // A vehicle sale paid in full by bank transfer moves FINALIZED -> PAID (AUT-1078).
      status: { in: [InvoiceStatus.FINALIZED, InvoiceStatus.PAID] },
      date: { gte: start, lte: end },
    };
    // AUT-1718: a full credit removes the sale, a partial credit only reduces its net proceeds.
    const creditedInvoices = await this.prisma.invoice.findMany({
      where: {
        ...periodInvoiceWhere,
        vehicle_sale: {
          is: {
            tenant_id: tenantId,
            site_id: siteId,
            status: VehicleSaleStatus.INVOICED,
            vehicle: { tenant_id: tenantId },
            ...sellerWhere,
          },
        },
        credit_notes: { some: { tenant_id: tenantId, status: 'FINALIZED' } },
      },
      select: {
        id: true,
        total_net: true,
        vehicle_sale: {
          select: { cost_basis_snapshot: true, inventory_role_snapshot: true },
        },
        credit_notes: {
          where: { tenant_id: tenantId, status: 'FINALIZED' },
          select: { total_net: true },
        },
      },
    });
    const credits = summarizeCredits(creditedInvoices);
    const invoiceWhere: Prisma.InvoiceWhereInput = {
      ...periodInvoiceWhere,
      ...(credits.fullyCreditedIds.length > 0
        ? { id: { notIn: credits.fullyCreditedIds } }
        : {}),
    };
    const saleWhere: Prisma.VehicleSaleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: VehicleSaleStatus.INVOICED,
      invoice: { is: invoiceWhere },
      vehicle: { tenant_id: tenantId },
      ...sellerWhere,
    };
    const sort = parseReportSort(params.sort, MARGIN_REPORT_SORT_FIELDS);
    const pageIds =
      sort && sort.field !== 'invoice_date'
        ? await this.marginPageIds(
            saleWhere,
            tenantId,
            siteId,
            credits.partialById,
            sort,
            skip,
            limit,
          )
        : undefined;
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
                tax_mode: true,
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
          invoiceWhere,
          undefined,
          creditedInvoices,
          sellerWhere,
        ),
        this.sellerSummary(tenantId, siteId, saleWhere, credits.partialById),
        ...MARGIN_ROLE_KEYS.map((key) =>
          this.marginSummary(
            tenantId,
            siteId,
            invoiceWhere,
            key === 'UNKNOWN' ? null : key,
            creditedInvoices,
            sellerWhere,
          ),
        ),
      ],
    );
    const sales = pageIds ? reorderByIds(foundSales, pageIds) : foundSales;
    const byInventoryRole = Object.fromEntries(
      MARGIN_ROLE_KEYS.map((key, index) => [key, roleSummaries[index]]),
    );
    return {
      data: sales.map((sale) => {
        const salePrice = sale.invoice!.total_net.sub(
          credits.partialById.get(sale.invoice!.id) ?? 0,
        );
        const cost = sale.cost_basis_snapshot;
        const margin = cost ? calculateGrossMargin(salePrice, cost) : null;
        return {
          id: sale.id,
          sale_number: sale.sale_number,
          vehicle_id: sale.vehicle_id,
          buyer_name: buyerName(sale.customer),
          make: sale.vehicle.make,
          model: sale.vehicle.model,
          year: sale.vehicle.year,
          inventory_role: sale.inventory_role_snapshot,
          invoice_id: sale.invoice!.id,
          invoice_number: sale.invoice!.invoice_number,
          invoice_date: sale.invoice!.date.toISOString(),
          sale_price: salePrice.toFixed(2),
          cost_basis_snapshot: cost?.toFixed(2) ?? null,
          gross_margin_eur: margin?.toFixed(2) ?? null,
          gross_margin_percent: margin
            ? averagePercent(margin, salePrice)
            : null,
          days_to_sell: sale.days_to_sell_snapshot,
          margin_taxed: sale.invoice!.tax_mode === 'MARGIN_SCHEME',
          site_id: sale.site_id,
          seller_employee_id: sale.seller_employee_id,
          seller_name: sale.seller_employee?.name ?? null,
        };
      }),
      meta: paginationMeta(summary.count, page, limit),
      totals: {
        ...summary,
        by_inventory_role: byInventoryRole,
        by_seller: bySeller,
      },
    };
  }

  /** Count, net proceeds and gross margin per seller over every sale in scope (not just the page). */
  private async sellerSummary(
    tenantId: string,
    siteId: SiteFilter,
    saleWhere: Prisma.VehicleSaleWhereInput,
    partialCredits: ReadonlyMap<string, Prisma.Decimal>,
  ) {
    const sales = await this.prisma.vehicleSale.findMany({
      where: { AND: [saleWhere], tenant_id: tenantId, site_id: siteId },
      select: {
        seller_employee_id: true,
        cost_basis_snapshot: true,
        seller_employee: { select: { name: true } },
        invoice: { select: { id: true, total_net: true } },
      },
    });
    return summarizeBySeller(
      sales.flatMap((sale) =>
        sale.invoice
          ? [
              {
                ...sale,
                net: sale.invoice.total_net.sub(
                  partialCredits.get(sale.invoice.id) ?? 0,
                ),
              },
            ]
          : [],
      ),
    );
  }

  /** Margin figures of the invoiced sales in scope; `role` narrows to one role snapshot (null = unknown). */
  private async marginSummary(
    tenantId: string,
    siteId: SiteFilter,
    invoiceWhere: Prisma.InvoiceWhereInput,
    role: VehicleInventoryRole | null | undefined,
    creditedInvoices: CreditedInvoice[],
    sellerWhere: Prisma.VehicleSaleWhereInput,
  ) {
    const credits = summarizeCredits(creditedInvoices, role);
    const roleWhere: Prisma.VehicleSaleWhereInput =
      role === undefined ? {} : { inventory_role_snapshot: role };
    const saleRelationWhere: Prisma.VehicleSaleWhereInput = {
      tenant_id: tenantId,
      site_id: siteId,
      status: VehicleSaleStatus.INVOICED,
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
          _sum: { cost_basis_snapshot: true },
          _avg: { cost_basis_snapshot: true, days_to_sell_snapshot: true },
        }),
        this.prisma.invoice.aggregate({
          where: {
            ...invoiceWhere,
            vehicle_sale: { is: saleRelationWhere },
          },
          _count: { _all: true },
          _sum: { total_net: true },
        }),
        this.prisma.invoice.aggregate({
          where: invoiceWithSnapshotWhere,
          _count: { _all: true },
          _sum: { total_net: true },
        }),
      ]);
    const costTotal = asDecimal(saleTotals._sum.cost_basis_snapshot);
    const netTotal = asDecimal(withSnapshot._sum.total_net).sub(
      credits.partialWithSnapshot,
    );
    const netAverage = averageOf(netTotal, withSnapshot._count?._all ?? 0);
    const salePriceTotal = asDecimal(invoiceTotals._sum.total_net).sub(
      credits.partialAll,
    );
    const grossMarginTotal = netTotal.sub(costTotal);
    return {
      count,
      gross_margin_total: grossMarginTotal.toFixed(2),
      gross_margin_average: averageDifference(
        netAverage,
        saleTotals._avg.cost_basis_snapshot,
      ),
      gross_margin_percent_average: averagePercent(grossMarginTotal, netTotal),
      sale_price_total: salePriceTotal.toFixed(2),
      sale_price_average:
        averageOf(salePriceTotal, invoiceTotals._count?._all ?? 0)?.toFixed(
          2,
        ) ?? null,
      cost_basis_total: costTotal.toFixed(2),
      cost_basis_average:
        saleTotals._avg.cost_basis_snapshot?.toFixed(2) ?? null,
      days_to_sell_average:
        saleTotals._avg.days_to_sell_snapshot?.toFixed(2) ?? null,
      gross_margin_known_count: knownSnapshotCount,
      gross_margin_unknown_count: count - knownSnapshotCount,
    };
  }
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
