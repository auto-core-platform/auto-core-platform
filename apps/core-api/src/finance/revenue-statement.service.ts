import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { calendarDateInTimeZone } from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  RevenueAmountsDto,
  RevenueDocumentRowDto,
  RevenueStatementDto,
  RevenueStatementQueryDto,
} from './dto/revenue-statement.dto.js';
import type {
  RevenueReportAmounts,
  RevenueReportDocument,
} from './finance-revenue-report.types.js';
import { FinanceService } from './finance.service.js';
import { customerName } from './receivables/receivables-items.js';

type DocumentHeader = Pick<
  RevenueDocumentRowDto,
  'number' | 'date' | 'customer_name'
>;

const CUSTOMER_NAME_SELECT = {
  select: { company_name: true, first_name: true, last_name: true },
} as const;

function amountsDto(amounts: RevenueReportAmounts): RevenueAmountsDto {
  return {
    net: amounts.net.toFixed(2),
    vat: amounts.vat.toFixed(2),
    gross: amounts.gross.toFixed(2),
  };
}

function sumOfKind(
  documents: readonly RevenueReportDocument[],
  ...kinds: RevenueReportDocument['kind'][]
): RevenueAmountsDto {
  const zero = new Prisma.Decimal(0);
  return amountsDto(
    documents
      .filter((document) => kinds.includes(document.kind))
      .reduce<RevenueReportAmounts>(
        (sum, document) => ({
          net: sum.net.add(document.net),
          vat: sum.vat.add(document.vat),
          gross: sum.gross.add(document.gross),
        }),
        { net: zero, vat: zero, gross: zero },
      ),
  );
}

/**
 * The revenue page (AUT-4415): the figures of `FinanceService.getRevenueReport`, the same
 * call the weekly report makes, plus number, date and customer of every counted document.
 * Access is the route permission; the site must be one of the signed-in user's sites.
 */
@Injectable()
export class RevenueStatementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly finance: FinanceService,
  ) {}

  async getStatement(
    query: RevenueStatementQueryDto,
  ): Promise<RevenueStatementDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = query.site_id ?? (await this.siteContext.getSiteId());
    const timezone = await this.siteTimeZone(tenantId, siteId);
    const today = calendarDateInTimeZone(new Date(), timezone);
    const from = query.from ?? query.to ?? today;
    const to = query.to ?? (from > today ? from : today);
    const report = await this.finance.getRevenueReport({
      from,
      to,
      site_id: siteId,
      compare_previous: false,
      enforce_report_role: false,
      include_documents: true,
    });
    const documents = report.documents ?? [];
    return {
      period: { from, to },
      site_id: siteId,
      totals: amountsDto(report.totals),
      invoiced: sumOfKind(documents, 'invoice'),
      credited: sumOfKind(documents, 'credit_note', 'credit_note_reversal'),
      by_source: report.by_source.map((row) => ({
        source: row.source,
        ...amountsDto(row),
      })),
      by_revenue_group: report.by_revenue_group.map((row) => ({
        revenue_group_id: row.revenue_group_id,
        name: row.name,
        ...amountsDto(row),
      })),
      documents: await this.documentRows(tenantId, timezone, documents),
    };
  }

  private async siteTimeZone(
    tenantId: string,
    siteId: string,
  ): Promise<string> {
    const site = await this.prisma.site.findFirst({
      where: { id: siteId, tenant_id: tenantId, is_active: true },
      select: { timezone: true },
    });
    if (!site) {
      throw new NotFoundException('Revenue report site not found');
    }
    return site.timezone;
  }

  private async documentRows(
    tenantId: string,
    timezone: string,
    documents: readonly RevenueReportDocument[],
  ): Promise<RevenueDocumentRowDto[]> {
    const idsOf = (kind: RevenueReportDocument['kind']) =>
      documents.filter((row) => row.kind === kind).map((row) => row.id);
    const [invoices, creditNotes, reversed] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { tenant_id: tenantId, id: { in: idsOf('invoice') } },
        select: {
          id: true,
          invoice_number: true,
          date: true,
          customer: CUSTOMER_NAME_SELECT,
        },
      }),
      this.prisma.creditNote.findMany({
        where: { tenant_id: tenantId, id: { in: idsOf('credit_note') } },
        select: {
          id: true,
          credit_number: true,
          date: true,
          original_invoice: { select: { customer: CUSTOMER_NAME_SELECT } },
        },
      }),
      this.prisma.creditNote.findMany({
        where: {
          tenant_id: tenantId,
          id: { in: idsOf('credit_note_reversal') },
        },
        select: {
          id: true,
          reversal_number: true,
          reversal_date: true,
          original_invoice: { select: { customer: CUSTOMER_NAME_SELECT } },
        },
      }),
    ]);
    // By kind and id: a credit note and its reversal share the id.
    const headers = new Map<string, DocumentHeader>([
      ...invoices.map((row): [string, DocumentHeader] => [
        `invoice:${row.id}`,
        {
          number: row.invoice_number ?? '',
          date: calendarDateInTimeZone(row.date, timezone),
          customer_name: customerName(row.customer),
        },
      ]),
      ...creditNotes.map((row): [string, DocumentHeader] => [
        `credit_note:${row.id}`,
        {
          number: row.credit_number ?? '',
          // A credit note date is a calendar day without a time.
          date: row.date.toISOString().slice(0, 10),
          customer_name: customerName(row.original_invoice.customer),
        },
      ]),
      ...reversed.map((row): [string, DocumentHeader] => [
        `credit_note_reversal:${row.id}`,
        {
          number: row.reversal_number ?? '',
          date: row.reversal_date?.toISOString().slice(0, 10) ?? '',
          customer_name: customerName(row.original_invoice.customer),
        },
      ]),
    ]);
    return documents
      .map((document) => ({
        id: document.id,
        kind: document.kind,
        source: document.source,
        ...(headers.get(`${document.kind}:${document.id}`) as DocumentHeader),
        ...amountsDto(document),
      }))
      .sort(
        (left, right) =>
          left.date.localeCompare(right.date) ||
          left.number.localeCompare(right.number),
      );
  }
}
