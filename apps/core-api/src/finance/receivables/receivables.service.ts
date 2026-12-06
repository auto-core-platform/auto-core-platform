import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GLOBAL_LIST_LIMIT_MAX } from '../../common/list-cursor/index.js';
import { LIST_CURSOR_ENDPOINT } from '../../common/list-cursor/list-cursor.constants.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../common/services/site-context.service.js';
import { viennaToday } from './receivables-bucket.js';
import { receivablesCsv } from './receivables-csv.js';
import {
  receivablesFilterHashInput,
  type ReceivablesFilter,
} from './receivables-filter.js';
import {
  loadOpenItems,
  type OpenItem,
  type ReceivablesQueryContext,
} from './receivables-items.js';
import {
  decodeKeyset,
  itemSortValue,
  keysetPage,
  nextCursor,
  physicalDirection,
  resolveReceivablesSort,
  type CursorBinding,
  type ReceivablesSort,
  type SortDirection,
} from './receivables-keyset.js';
import {
  aggregateByCustomer,
  summarizeBuckets,
  type CustomerAggregate,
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

const money = (value: Prisma.Decimal): string => value.toFixed(2);

function toRowDto(item: OpenItem): ReceivableRowDto {
  return {
    id: item.id,
    invoiceNumber: item.invoiceNumber,
    status: item.status,
    invoiceDate: item.invoiceDay,
    dueDate: item.dueDay,
    customerId: item.customerId,
    customerName: item.customerName,
    customerType: item.customerType,
    legalEntityId: item.legalEntityId,
    legalEntityName: item.legalEntityName,
    siteId: item.siteId,
    siteName: item.siteName,
    currency: item.currency,
    gross: money(item.gross),
    credited: money(item.credited),
    paid: money(item.paid),
    outstanding: money(item.outstanding),
    daysOverdue: item.daysOverdue,
    bucket: item.bucket,
    lastPaymentDate: item.lastPaymentDay,
    paymentUnderReview: item.pending.gt(0),
    overpayment: item.signedBalance.lt(0),
  };
}

function toCustomerDto(row: CustomerAggregate): ReceivableCustomerRowDto {
  return {
    customerId: row.id,
    customerName: row.customerName,
    customerType: row.customerType,
    openTotal: money(row.openTotal),
    overdueTotal: money(row.overdueTotal),
    oldestDueDate: row.oldestDueDay,
    invoiceCount: row.invoiceCount,
    nonEurInvoiceCount: row.nonEurInvoiceCount,
    buckets: {
      notDue: money(row.buckets.NOT_DUE),
      days1To30: money(row.buckets.DAYS_1_30),
      days31To60: money(row.buckets.DAYS_31_60),
      days61To90: money(row.buckets.DAYS_61_90),
      days91Plus: money(row.buckets.DAYS_91_PLUS),
    },
  };
}

/** Splits the `limit + 1` rows of a keyset read into the page and its next cursor. */
function splitPage<T>(
  rows: readonly T[],
  limit: number,
  cursorFor: (last: T) => string,
): { page: T[]; hasNextPage: boolean; nextCursor: string | null } {
  const hasNextPage = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    page,
    hasNextPage,
    nextCursor: hasNextPage && last ? cursorFor(last) : null,
  };
}

const sortKind = (sort: ReceivablesSort): 'date' | 'amount' =>
  sort.field === 'outstanding' ? 'amount' : 'date';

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
    const kind = sortKind(sort);
    const after = decodeKeyset(query.cursor, binding, kind);
    const items = await loadOpenItems(this.prisma, context);
    const rows = keysetPage(
      items,
      (item) => ({ value: itemSortValue(sort, item), id: item.id }),
      kind,
      physicalDirection(sort),
      after,
      limit + 1,
    );
    const {
      page,
      hasNextPage,
      nextCursor: next,
    } = splitPage(rows, limit, (last) =>
      nextCursor(binding, itemSortValue(sort, last), last.id),
    );
    return {
      data: page.map(toRowDto),
      meta: { hasNextPage, limit, totalCount: items.length, nextCursor: next },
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
    const after = decodeKeyset(query.cursor, binding, 'amount');
    const items = await loadOpenItems(this.prisma, context);
    const rows = keysetPage(
      aggregateByCustomer(items, context.today),
      (row) => ({ value: money(row.openTotal), id: row.id }),
      'amount',
      direction,
      after,
      limit + 1,
    );
    const {
      page,
      hasNextPage,
      nextCursor: next,
    } = splitPage(rows, limit, (last) =>
      nextCursor(binding, money(last.openTotal), last.id),
    );
    return {
      data: page.map(toCustomerDto),
      meta: { hasNextPage, limit, nextCursor: next },
    };
  }

  async summary(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<ReceivablesSummaryDto> {
    const { context } = await this.resolveContext(toFilter(query), now);
    const items = await loadOpenItems(this.prisma, context);
    const { buckets: summaries, nonEurInvoiceCount: nonEur } =
      summarizeBuckets(items);
    const buckets = summaries.map((summary) => ({
      bucket: summary.bucket,
      invoiceCount: summary.invoiceCount,
      outstanding: money(summary.outstanding),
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

  /** Same filters and sort as the list, read once and capped at the former page limit. */
  async exportCsv(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<string> {
    const { context } = await this.resolveContext(toFilter(query), now);
    const sort = resolveReceivablesSort(undefined, undefined);
    const items = await loadOpenItems(this.prisma, context);
    const rows = keysetPage(
      items,
      (item) => ({ value: itemSortValue(sort, item), id: item.id }),
      sortKind(sort),
      physicalDirection(sort),
      null,
      CSV_PAGE_SIZE * CSV_MAX_PAGES,
    );
    return receivablesCsv(rows.map(toRowDto));
  }
}
