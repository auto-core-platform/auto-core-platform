import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { GLOBAL_LIST_LIMIT_MAX } from '../../common/list-cursor/index.js';
import {
  encodeListCursor,
  listCursorInvalidException,
  parseListCursorParam,
} from '../../common/list-cursor/list-cursor.codec.js';
import {
  LIST_CURSOR_ENDPOINT,
  UNSCOPED_LIST_CURSOR_VERSION,
} from '../../common/list-cursor/list-cursor.constants.js';
import { hashListFilterContext } from '../../common/list-cursor/list-cursor.filter-hash.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { viennaToday } from '../receivables/receivables-bucket.js';
import { paymentJournalCsv } from './payment-journal-csv.js';
import {
  journalEntries,
  journalSortKey,
  journalTotals,
  type JournalEntry,
  type JournalPeriod,
  type JournalTotals,
} from './payment-journal-entries.js';
import {
  loadJournalDetails,
  loadJournalSources,
  type JournalScope,
} from './payment-journal-queries.js';
import { toJournalRow } from './payment-journal-rows.js';
import type {
  ListPaymentJournalQueryDto,
  ListPaymentJournalResponseDto,
  PaymentJournalFilterQueryDto,
  PaymentJournalRowDto,
  PaymentJournalSummaryDto,
} from './payment-journal.dto.js';

const DEFAULT_LIMIT = 50;
/** Upper bound of payments read for one period; a larger period must be narrowed instead of being cut off. */
export const PAYMENT_JOURNAL_MAX_PAYMENTS = 50_000;

type Context = { scope: JournalScope; period: JournalPeriod; sites: string[] };

function toTotalsDto(totals: JournalTotals) {
  return {
    currency: totals.currency,
    cash: totals.cash.toFixed(2),
    card: totals.card.toFixed(2),
    bankTransfer: totals.bankTransfer.toFixed(2),
    payout: totals.payout.toFixed(2),
    total: totals.total.toFixed(2),
    offset: totals.offset.toFixed(2),
  };
}

/** Customer payments across all invoices of the caller's sites (AUT-4416). Read only. */
@Injectable()
export class PaymentJournalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** Tenant plus active site memberships; a site outside them answers 404. */
  private async resolveContext(
    query: PaymentJournalFilterQueryDto,
    now: Date,
  ): Promise<Context> {
    const tenantId = await this.tenantContext.getTenantId();
    const sites = await this.siteContext.listAuthorizedSiteIds();
    if (query.siteId && !sites.includes(query.siteId)) {
      throw new NotFoundException();
    }
    const today = viennaToday(now);
    return {
      sites,
      scope: {
        tenantId,
        siteIds: query.siteId ? [query.siteId] : sites,
        method: query.method,
      },
      period: {
        from: query.from ?? today,
        to: query.to ?? today,
        dateBasis: query.dateBasis ?? 'recorded',
      },
    };
  }

  private async entries({ scope, period }: Context): Promise<JournalEntry[]> {
    const payments = await loadJournalSources(
      this.prisma,
      scope,
      period,
      PAYMENT_JOURNAL_MAX_PAYMENTS + 1,
    );
    if (payments.length > PAYMENT_JOURNAL_MAX_PAYMENTS) {
      throw new UnprocessableEntityException({
        code: 'PAYMENT_JOURNAL_TOO_LARGE',
        message:
          'The period has more than 50000 payments. Choose a shorter period.',
      });
    }
    return journalEntries(payments, period);
  }

  private async rows(
    tenantId: string,
    entries: readonly JournalEntry[],
  ): Promise<PaymentJournalRowDto[]> {
    const details = await loadJournalDetails(
      this.prisma,
      tenantId,
      entries.map((entry) => entry.paymentId),
    );
    return entries.flatMap((entry) => {
      const detail = details.get(entry.paymentId);
      return detail ? [toJournalRow(entry, detail)] : [];
    });
  }

  async list(
    query: ListPaymentJournalQueryDto,
    now: Date = new Date(),
  ): Promise<ListPaymentJournalResponseDto> {
    const context = await this.resolveContext(query, now);
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, GLOBAL_LIST_LIMIT_MAX);
    const binding = {
      endpoint: LIST_CURSOR_ENDPOINT.paymentJournal,
      tenantId: context.scope.tenantId,
      siteId: '',
      filterHash: hashListFilterContext({
        ...context.period,
        method: context.scope.method ?? null,
        siteIds: [...context.scope.siteIds].sort(),
      }),
      sortField: 'date',
      sortDirection: 'desc' as const,
    };
    const after = parseListCursorParam(query.cursor, binding)?.sv;
    if (after !== undefined && typeof after !== 'string') {
      throw listCursorInvalidException();
    }
    const all = await this.entries(context);
    const rest = after
      ? all.filter((entry) => journalSortKey(entry) < after)
      : all;
    const page = rest.slice(0, limit);
    const last = page.at(-1);
    const hasNextPage = rest.length > page.length;
    return {
      data: await this.rows(context.scope.tenantId, page),
      meta: {
        hasNextPage,
        limit,
        nextCursor:
          hasNextPage && last
            ? encodeListCursor({
                v: UNSCOPED_LIST_CURSOR_VERSION,
                ep: binding.endpoint,
                sort: binding.sortField,
                dir: binding.sortDirection,
                fh: binding.filterHash,
                tid: binding.tenantId,
                sid: binding.siteId,
                sv: journalSortKey(last),
                id: last.paymentId,
              })
            : null,
      },
    };
  }

  async summary(
    query: PaymentJournalFilterQueryDto,
    now: Date = new Date(),
  ): Promise<PaymentJournalSummaryDto> {
    const context = await this.resolveContext(query, now);
    const entries = await this.entries(context);
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: context.scope.tenantId, id: { in: context.sites } },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
    return {
      from: context.period.from,
      to: context.period.to,
      entryCount: entries.length,
      totals: journalTotals(entries).map(toTotalsDto),
      sites,
    };
  }

  async exportCsv(
    query: PaymentJournalFilterQueryDto,
    now: Date = new Date(),
  ): Promise<string> {
    const context = await this.resolveContext(query, now);
    const entries = await this.entries(context);
    return paymentJournalCsv(await this.rows(context.scope.tenantId, entries));
  }
}
