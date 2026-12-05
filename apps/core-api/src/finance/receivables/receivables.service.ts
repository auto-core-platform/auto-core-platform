import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GLOBAL_LIST_LIMIT_MAX } from '../../common/list-cursor/index.js';
import { LIST_CURSOR_ENDPOINT } from '../../common/list-cursor/list-cursor.constants.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../common/services/site-context.service.js';
import {
  RECEIVABLE_BUCKETS,
  viennaToday,
  type ReceivableBucket,
} from './receivables-bucket.js';
import { receivablesCsv } from './receivables-csv.js';
import {
  receivablesFilterHashInput,
  type ReceivablesFilter,
} from './receivables-filter.js';
import {
  keysetConditionSql,
  nextCursor,
  resolveReceivablesSort,
  sortColumn,
  sqlDirection,
  type CursorBinding,
  type SortDirection,
} from './receivables-keyset.js';
import {
  countSql,
  customersSql,
  nonEurCountSql,
  queryRows,
  pageSql,
  summarySql,
  type CustomerAggregateRow,
  type ReceivableRow,
  type ReceivablesQueryContext,
  type SummaryBucketRow,
} from './receivables-queries.js';
import type {
  ListReceivableCustomersQueryDto,
  ListReceivableCustomersResponseDto,
  ListReceivablesQueryDto,
  ListReceivablesResponseDto,
  ReceivableCustomerRowDto,
  ReceivableRowDto,
  ReceivablesFilterQueryDto,
  ReceivablesSummaryDto,
} from './receivables.dto.js';

const DEFAULT_LIMIT = 50;
const CSV_PAGE_SIZE = 100;
const CSV_MAX_PAGES = 500;

type Scope = {
  tenantId: string;
  activeSiteId: string;
  siteIds: string[];
};

const day = (value: Date | null): string | null =>
  value ? value.toISOString().slice(0, 10) : null;
const money = (value: Prisma.Decimal): string => value.toFixed(2);

function toRowDto(row: ReceivableRow): ReceivableRowDto {
  return {
    id: row.id,
    invoiceNumber: row.invoice_number,
    status: row.status,
    invoiceDate: day(row.date_day) ?? '',
    dueDate: day(row.due_day) ?? '',
    customerId: row.customer_id,
    customerName: row.customer_name,
    customerType: row.customer_type,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity_name,
    siteId: row.site_id,
    siteName: row.site_name,
    currency: row.currency,
    gross: money(row.gross),
    credited: money(row.credited),
    paid: money(row.paid),
    outstanding: money(row.outstanding),
    daysOverdue: row.days_overdue,
    bucket: row.bucket as ReceivableBucket,
    lastPaymentDate: day(row.last_payment_date),
    paymentUnderReview: row.pending.gt(0),
    overpayment: row.signed_balance.lt(0),
  };
}

function toCustomerDto(row: CustomerAggregateRow): ReceivableCustomerRowDto {
  return {
    customerId: row.id,
    customerName: row.customer_name,
    customerType: row.customer_type,
    openTotal: money(row.open_total),
    overdueTotal: money(row.overdue_total),
    oldestDueDate: day(row.oldest_due_day),
    invoiceCount: row.invoice_count,
    nonEurInvoiceCount: row.non_eur_invoice_count,
    buckets: {
      notDue: money(row.not_due),
      days1To30: money(row.days_1_30),
      days31To60: money(row.days_31_60),
      days61To90: money(row.days_61_90),
      days91Plus: money(row.days_91_plus),
    },
  };
}

function toFilter(query: ReceivablesFilterQueryDto): ReceivablesFilter {
  return {
    legalEntityId: query.legalEntityId,
    siteId: query.siteId,
    customerId: query.customerId,
    bucket: query.bucket,
    overdueOnly: query.overdueOnly || undefined,
    minOutstanding: query.minOutstanding,
    dueFrom: query.dueFrom,
    dueTo: query.dueTo,
    customerType: query.customerType,
  };
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), GLOBAL_LIST_LIMIT_MAX);
}

/** Open items per invoice and per customer (AUT-1075). Balances come from the shared AUT-1074 SQL. */
@Injectable()
export class ReceivablesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** Tenant + legal entity + site memberships, like `loadBankAccess`; an unknown scope answers 404. */
  private async resolveContext(
    filter: ReceivablesFilter,
    now: Date,
  ): Promise<{ scope: Scope; context: ReceivablesQueryContext }> {
    const tenantId = await this.tenantContext.getTenantId();
    const firebaseUid = this.tenantContext.getAuthenticatedUser()?.userId ?? '';
    const member = await this.prisma.tenantMember.findFirst({
      where: {
        tenant_id: tenantId,
        is_active: true,
        user: { firebaseUid },
      },
      select: { user_id: true },
    });
    if (!member) throw new NotFoundException();
    const memberships = await this.prisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        user_id: member.user_id,
        is_active: true,
        tenantMember: { tenant_id: tenantId, is_active: true },
        site: { tenant_id: tenantId, is_active: true },
      },
      select: { site_id: true },
    });
    const siteIds = memberships.map(({ site_id }) => site_id);
    if (filter.siteId && !siteIds.includes(filter.siteId)) {
      throw new NotFoundException();
    }
    if (filter.legalEntityId) {
      const entity = await this.prisma.legalEntity.findFirst({
        where: { tenant_id: tenantId, id: filter.legalEntityId },
        select: { id: true },
      });
      if (!entity) throw new NotFoundException();
    }
    const activeSiteId = (await this.siteContext.findSiteId()) ?? '';
    return {
      scope: { tenantId, activeSiteId, siteIds },
      context: { tenantId, siteIds, today: viennaToday(now), filter },
    };
  }

  private binding(
    scope: Scope,
    context: ReceivablesQueryContext,
    endpoint: CursorBinding['endpoint'],
    sortField: string,
    direction: SortDirection,
  ): CursorBinding {
    return {
      endpoint,
      tenantId: scope.tenantId,
      siteId: scope.activeSiteId,
      filterHashInput: receivablesFilterHashInput(
        context.filter,
        scope.siteIds,
      ),
      sortField,
      direction,
    };
  }

  async list(
    query: ListReceivablesQueryDto,
    now: Date = new Date(),
  ): Promise<ListReceivablesResponseDto> {
    const { scope, context } = await this.resolveContext(toFilter(query), now);
    const sort = resolveReceivablesSort(query.sortField, query.sortDirection);
    const limit = clampLimit(query.limit);
    const binding = this.binding(
      scope,
      context,
      LIST_CURSOR_ENDPOINT.receivables,
      sort.field,
      sort.direction,
    );
    const keyset = keysetConditionSql(
      query.cursor,
      binding,
      sortColumn(sort),
      Prisma.sql`r.id`,
      sort.field === 'outstanding' ? 'amount' : 'date',
      sqlDirection(sort),
    );
    const rows = await queryRows<ReceivableRow>(
      this.prisma,
      pageSql(context, sort, keyset, limit + 1),
    );
    const [{ total }] = await queryRows<{ total: number }>(
      this.prisma,
      countSql(context),
    );
    const hasNextPage = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toRowDto),
      meta: {
        hasNextPage,
        limit,
        totalCount: total,
        nextCursor:
          hasNextPage && last
            ? nextCursor(
                binding,
                sort.field === 'outstanding'
                  ? money(last.outstanding)
                  : (day(last.due_day) ?? ''),
                last.id,
              )
            : null,
      },
    };
  }

  async customers(
    query: ListReceivableCustomersQueryDto,
    now: Date = new Date(),
  ): Promise<ListReceivableCustomersResponseDto> {
    const { scope, context } = await this.resolveContext(toFilter(query), now);
    const direction = query.sortDirection ?? 'desc';
    const limit = clampLimit(query.limit);
    const binding = this.binding(
      scope,
      context,
      LIST_CURSOR_ENDPOINT.receivableCustomers,
      'openTotal',
      direction,
    );
    const keyset = keysetConditionSql(
      query.cursor,
      binding,
      Prisma.sql`a.open_total`,
      Prisma.sql`a.id`,
      'amount',
      direction,
    );
    const rows = await queryRows<CustomerAggregateRow>(
      this.prisma,
      customersSql(context, direction, keyset, limit + 1),
    );
    const hasNextPage = rows.length > limit;
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toCustomerDto),
      meta: {
        hasNextPage,
        limit,
        nextCursor:
          hasNextPage && last
            ? nextCursor(binding, money(last.open_total), last.id)
            : null,
      },
    };
  }

  async summary(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<ReceivablesSummaryDto> {
    const { context } = await this.resolveContext(toFilter(query), now);
    const rows = await queryRows<SummaryBucketRow>(
      this.prisma,
      summarySql(context),
    );
    const [{ total: nonEur }] = await queryRows<{ total: number }>(
      this.prisma,
      nonEurCountSql(context),
    );
    const byBucket = new Map(rows.map((row) => [row.bucket, row]));
    const buckets = RECEIVABLE_BUCKETS.map((bucket) => ({
      bucket,
      invoiceCount: byBucket.get(bucket)?.invoice_count ?? 0,
      outstanding: money(
        byBucket.get(bucket)?.outstanding ?? new Prisma.Decimal(0),
      ),
    }));
    const sum = (items: typeof buckets) =>
      items.reduce(
        (acc, item) => acc.plus(item.outstanding),
        new Prisma.Decimal(0),
      );
    return {
      referenceDate: context.today,
      totalOutstanding: money(sum(buckets)),
      totalOverdue: money(sum(buckets.filter((b) => b.bucket !== 'NOT_DUE'))),
      invoiceCount: buckets.reduce((acc, b) => acc + b.invoiceCount, 0),
      nonEurInvoiceCount: nonEur,
      buckets,
    };
  }

  /** Same filters and sort as the list, read page by page through the same keyset query. */
  async exportCsv(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<string> {
    const rows: ReceivableRowDto[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < CSV_MAX_PAGES; page += 1) {
      const result = await this.list(
        { ...query, cursor, limit: CSV_PAGE_SIZE },
        now,
      );
      rows.push(...result.data);
      if (!result.meta.nextCursor) break;
      cursor = result.meta.nextCursor;
    }
    return receivablesCsv(rows);
  }
}
