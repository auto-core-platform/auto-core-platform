import { Injectable, NotFoundException } from '@nestjs/common';
import { LegacyDocumentType } from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { VehicleStockReportsService } from '../../vehicle-stock/vehicle-stock-reports.service.js';
import { FinanceService } from '../finance.service.js';
import type { RevenueReportDocument } from '../finance-revenue-report.types.js';
import { documentsOfRow } from './gross-profit.documents.js';
import {
  GROSS_PROFIT_ALL_SITES,
  type GrossProfitQueryDto,
  type GrossProfitReportDto,
} from './gross-profit.dto.js';
import { buildEntries } from './gross-profit.entries.js';
import { sumRows, toFigures, totalOfRows } from './gross-profit.figures.js';
import { loadGrossProfitData } from './gross-profit.loader.js';
import {
  grossProfitPeriods,
  type GrossProfitPeriod,
} from './gross-profit.period.js';
import { GROSS_PROFIT_ROWS } from './gross-profit.types.js';

type ReportSite = { id: string; timezone: string };

/**
 * Gross profit per area (AUT-4519). Net revenue comes from `FinanceService.getRevenueReport`, one
 * call per site, so both pages always agree; the cars row uses the vehicle margin report.
 */
@Injectable()
export class GrossProfitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly finance: FinanceService,
    private readonly vehicleReports: VehicleStockReportsService,
  ) {}

  async getReport(query: GrossProfitQueryDto): Promise<GrossProfitReportDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const sites = await this.resolveSites(tenantId, query.site_id);
    const today = calendarDateInTimeZone(new Date(), sites[0].timezone);
    const month = query.month ?? today.slice(0, 7);
    const range = query.range ?? 'month';
    const periods = grossProfitPeriods(month, range, today);
    const [current, previous, importedCurrent, importedPrevious] =
      await Promise.all([
        this.periodReport(tenantId, sites, periods.current),
        this.periodReport(tenantId, sites, periods.previous),
        this.importedCount(tenantId, sites, query.site_id, periods.current),
        this.importedCount(tenantId, sites, query.site_id, periods.previous),
      ]);
    return {
      month,
      range,
      site_id: query.site_id === GROSS_PROFIT_ALL_SITES ? null : sites[0].id,
      period: periods.current,
      previous_period: periods.previous,
      rows: GROSS_PROFIT_ROWS.map((row) => ({
        row,
        current: toFigures(current.rows.get(row)!, row),
        previous: toFigures(previous.rows.get(row)!, row),
      })),
      total: {
        current: toFigures(totalOfRows(current.rows), 'total'),
        previous: toFigures(totalOfRows(previous.rows), 'total'),
      },
      imported: { current: importedCurrent, previous: importedPrevious },
      ...(query.row
        ? {
            documents: documentsOfRow(
              current.entries,
              query.row,
              current.headers,
              current.timezones,
            ),
          }
        : {}),
    };
  }

  /** The active site, one authorized site, or every authorized active site. */
  private async resolveSites(
    tenantId: string,
    requested?: string,
  ): Promise<ReportSite[]> {
    const authorized = await this.siteContext.listAuthorizedSiteIds();
    const wanted =
      requested === GROSS_PROFIT_ALL_SITES
        ? authorized
        : [requested ?? (await this.siteContext.getSiteId())];
    const sites = await this.prisma.site.findMany({
      where: {
        tenant_id: tenantId,
        id: { in: wanted.filter((id) => authorized.includes(id)) },
        is_active: true,
      },
      select: { id: true, timezone: true },
      orderBy: { id: 'asc' },
    });
    if (sites.length === 0) {
      throw new NotFoundException('Gross profit report site not found');
    }
    return sites;
  }

  private async periodReport(
    tenantId: string,
    sites: ReportSite[],
    period: GrossProfitPeriod,
  ) {
    const documents: RevenueReportDocument[] = [];
    const timezones = new Map<string, string>();
    for (const site of sites) {
      const report = await this.finance.getRevenueReport({
        ...period,
        site_id: site.id,
        enforce_report_role: false,
        include_documents: true,
        include_lines: true,
      });
      for (const document of report.documents ?? []) {
        documents.push(document);
        timezones.set(`${document.kind}:${document.id}`, site.timezone);
      }
    }
    const [data, cars] = await Promise.all([
      loadGrossProfitData(this.prisma, tenantId, documents),
      this.vehicleReports.marginFigures(
        sites.map((site) => site.id),
        period.from,
        period.to,
      ),
    ]);
    const entries = buildEntries(documents, {
      ...data,
      carCosts: cars.costByDocument,
    });
    return {
      entries,
      rows: sumRows(entries, cars),
      headers: data.headers,
      timezones,
    };
  }

  /** Imported invoices are not revenue of this system; the page says how many there are. */
  private importedCount(
    tenantId: string,
    sites: ReportSite[],
    requested: string | undefined,
    period: GrossProfitPeriod,
  ): Promise<number> {
    const siteIds = { in: sites.map((site) => site.id) };
    return this.prisma.legacyDocument.count({
      where: {
        tenant_id: tenantId,
        ...(requested === GROSS_PROFIT_ALL_SITES
          ? { OR: [{ site_id: siteIds }, { site_id: null }] }
          : { site_id: siteIds }),
        doc_type: {
          in: [LegacyDocumentType.INVOICE, LegacyDocumentType.CREDIT_MEMO],
        },
        doc_date: {
          gte: new Date(`${period.from}T00:00:00.000Z`),
          lte: new Date(`${period.to}T00:00:00.000Z`),
        },
        superseded_by_run_id: null,
      },
    });
  }
}
