import { Injectable } from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  Prisma,
  WorkshopLineItemType,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { localDateStartUtc } from '../../workshop/workshop-kpi-reports.math.js';
import { aggregateRevenueReport } from '../finance-revenue-report.aggregate.js';
import { addCalendarDays } from '../finance-revenue-report.period.js';
import { viennaToday } from '../receivables/receivables-bucket.js';
import {
  dashboardRevenuePeriods,
  type DashboardPeriod,
} from './dashboard-revenue.period.js';
import type {
  DashboardRevenuePeriodDto,
  DashboardRevenueResponseDto,
} from './dashboard-revenue.dto.js';

/** Line kinds, fed to the report aggregation as its grouping key. */
const LABOR = 1;
const PARTS = 2;

type ReportSite = { id: string; timezone: string };

type ClassifiableLine = {
  catalog_item_id: string | null;
  workshop_task_line_item: { type: WorkshopLineItemType } | null;
};

/**
 * Labor and parts come from the billed order line; a line without one that
 * names a catalog article is a part (counter sale). Everything else (fees,
 * shop supplies, free text) is "other". Vehicle sales are told apart by the
 * invoice, not by the line.
 */
export function revenueLineKind(line: ClassifiableLine): number | null {
  const type = line.workshop_task_line_item?.type;
  if (type) {
    if (type === WorkshopLineItemType.LABOR) return LABOR;
    return type === WorkshopLineItemType.PART ? PARTS : null;
  }
  return line.catalog_item_id ? PARTS : null;
}

const lineKindSelect = {
  catalog_item_id: true,
  workshop_task_line_item: { select: { type: true } },
} satisfies Prisma.InvoiceItemSelect;

/**
 * Net revenue of the month for the dashboard, over every site the member may
 * work on (never a caller-provided site list).
 */
@Injectable()
export class DashboardRevenueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async summary(now: Date = new Date()): Promise<DashboardRevenueResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: siteIds }, is_active: true },
      select: { id: true, timezone: true },
    });
    const periods = dashboardRevenuePeriods(viennaToday(now));
    const [current, previous] = await Promise.all([
      this.periodRevenue(tenantId, sites, periods.current),
      this.periodRevenue(tenantId, sites, periods.previous),
    ]);
    return { siteCount: sites.length, current, previous };
  }

  private async periodRevenue(
    tenantId: string,
    sites: ReportSite[],
    period: DashboardPeriod,
  ): Promise<DashboardRevenuePeriodDto> {
    const [invoices, creditNotes] = await Promise.all([
      this.loadInvoices(tenantId, sites, period),
      this.loadCreditNotes(tenantId, sites, period),
    ]);
    const report = aggregateRevenueReport({
      period: { ...period, timezone: 'site' },
      site_id: null,
      invoices,
      creditNotes,
    });
    const groupNet = (kind: number) =>
      report.by_revenue_group.find((row) => row.revenue_group_id === kind)
        ?.net ?? new Prisma.Decimal(0);
    const labor = groupNet(LABOR);
    const parts = groupNet(PARTS);
    const vehicles =
      report.by_source.find((row) => row.source === 'vehicle_sales')?.net ??
      new Prisma.Decimal(0);
    return {
      ...period,
      total: report.totals.net.toFixed(2),
      labor: labor.toFixed(2),
      parts: parts.toFixed(2),
      vehicles: vehicles.toFixed(2),
      other: report.totals.net.sub(labor).sub(parts).sub(vehicles).toFixed(2),
    };
  }

  private async loadInvoices(
    tenantId: string,
    sites: ReportSite[],
    period: DashboardPeriod,
  ) {
    if (sites.length === 0) return [];
    const rows = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        status: {
          in: [
            InvoiceStatus.FINALIZED,
            InvoiceStatus.ISSUED,
            InvoiceStatus.PAID,
          ],
        },
        OR: sites.map((site) => ({
          site_id: site.id,
          date: {
            gte: localDateStartUtc(period.from, site.timezone),
            lt: localDateStartUtc(addCalendarDays(period.to, 1), site.timezone),
          },
        })),
      },
      select: {
        id: true,
        tax_mode: true,
        workshop_order_id: true,
        vehicle_sale_id: true,
        origin: true,
        cost_bearer: true,
        global_discount_type: true,
        global_discount_value: true,
        total_net: true,
        total_tax: true,
        total_gross: true,
        items: {
          where: { tenant_id: tenantId },
          select: {
            id: true,
            quantity: true,
            unit_price: true,
            line_total: true,
            line_discount_type: true,
            line_discount_value: true,
            tax_rate: true,
            non_revenue: true,
            ...lineKindSelect,
          },
          orderBy: { id: 'asc' },
        },
      },
      orderBy: { id: 'asc' },
    });
    const snapshots = await this.loadCollectiveSnapshots(
      tenantId,
      rows.filter((invoice) => invoice.origin).map((invoice) => invoice.id),
    );
    return rows.map((invoice) => ({
      ...invoice,
      snapshot: snapshots.get(invoice.id),
      items: invoice.items.map((item) => ({
        ...item,
        revenue_group_id: invoice.vehicle_sale_id
          ? null
          : revenueLineKind(item),
      })),
    }));
  }

  /** Only a collective invoice has its nets in the snapshot, so no other snapshot is loaded. */
  private async loadCollectiveSnapshots(
    tenantId: string,
    invoiceIds: string[],
  ): Promise<Map<string, unknown>> {
    if (invoiceIds.length === 0) return new Map();
    const rows = await this.prisma.invoice.findMany({
      where: { tenant_id: tenantId, id: { in: invoiceIds } },
      select: { id: true, snapshot: true },
      orderBy: { id: 'asc' },
    });
    return new Map(rows.map((row) => [row.id, row.snapshot]));
  }

  private async loadCreditNotes(
    tenantId: string,
    sites: ReportSite[],
    period: DashboardPeriod,
  ) {
    const dated = {
      gte: new Date(`${period.from}T00:00:00.000Z`),
      lte: new Date(`${period.to}T00:00:00.000Z`),
    };
    // AUT-2954: a reversed note keeps counting on its date; its reversal adds it back on its own.
    const load = (where: Prisma.CreditNoteWhereInput) =>
      this.prisma.creditNote.findMany({
        where: {
          ...where,
          tenant_id: tenantId,
          site_id: { in: sites.map((site) => site.id) },
        },
        select: {
          id: true,
          total_net: true,
          total_tax: true,
          total_gross: true,
          snapshot: true,
          original_invoice: {
            select: {
              workshop_order_id: true,
              vehicle_sale_id: true,
              cost_bearer: true,
              tax_mode: true,
              total_tax: true,
            },
          },
          items: {
            where: { tenant_id: tenantId },
            select: {
              snapshot: true,
              original_invoice_item: {
                select: { ...lineKindSelect, non_revenue: true },
              },
            },
          },
        },
        orderBy: { id: 'asc' },
      });
    const [credits, reversals] = await Promise.all([
      load({
        status: {
          in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
        },
        date: dated,
      }),
      load({ status: CreditNoteStatus.REVERSED, reversal_date: dated }),
    ]);
    const rows = [
      ...credits.map((note) => ({ ...note, reversal: false })),
      ...reversals.map((note) => ({ ...note, reversal: true })),
    ];
    return rows.map((note) => ({
      ...note,
      items: note.items.map((item) => ({
        snapshot: item.snapshot,
        original_invoice_item: {
          non_revenue: item.original_invoice_item.non_revenue,
          revenue_group_id: note.original_invoice.vehicle_sale_id
            ? null
            : revenueLineKind(item.original_invoice_item),
        },
      })),
    }));
  }
}
