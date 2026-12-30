import { sumCustomerCredit } from './customer-credit.js';
import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { GLOBAL_LIST_LIMIT_MAX } from '../../common/list-cursor/index.js';
import { LIST_CURSOR_ENDPOINT } from '../../common/list-cursor/list-cursor.constants.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../common/services/site-context.service.js';
import { viennaToday } from './receivables-bucket.js';
import { receivablesCsv } from './receivables-csv.js';
import { loadMemberSiteIds } from './member-site-ids.js';
import {
  receivablesFilterHashInput,
  type ReceivablesFilter,
} from './receivables-filter.js';
import {
  loadCustomerLabels,
  loadOpenBalances,
  withDisplay,
  type CustomerLabel,
  type OpenBalance,
  type OpenItem,
  type ReceivablesQueryContext,
} from './receivables-items.js';
import {
  loadCustomerReach,
  type CustomerReach,
} from './receivables-contacts.js';
import { isDunningEnabled, loadDunningMarks } from './receivables-dunning.js';
import { loadReceivableFlags } from './receivables-flag.js';
import {
  decodeKeyset,
  itemSortValue,
  keysetPage,
  nextCursor,
  physicalDirection,
  resolveReceivablesSort,
  sortKind,
  type CursorBinding,
  type SortDirection,
} from './receivables-keyset.js';
import {
  aggregateByCustomer,
  listableBalances,
  summarizeBuckets,
  sumOutstandingOf,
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
/** Upper bound of one CSV export; larger results must be narrowed by filters instead of being cut off. */
const CSV_MAX_ROWS = 50_000;

type Scope = {
  tenantId: string;
  activeSiteId: string;
  siteIds: string[];
  dunning: boolean;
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
    customerCredit: money(Prisma.Decimal.max(0, item.signedBalance.negated())),
    payoutOpen: item.payoutOpen,
    ...(item.flag ? { flag: item.flag } : {}),
    ...(item.dunning
      ? {
          dunningLevel: item.dunning.level,
          dunningBlocked: item.dunning.blocked,
        }
      : {}),
  };
}

function toCustomerDto(
  row: CustomerAggregate,
  label: CustomerLabel | undefined,
  reach: CustomerReach | undefined,
): ReceivableCustomerRowDto {
  return {
    customerId: row.id,
    customerName: label?.name ?? '',
    customerType: label?.type ?? '',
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
    phone: reach?.phone ?? null,
    email: reach?.email ?? null,
    lastContact: reach?.lastContact ?? null,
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

function toFilter(query: ReceivablesFilterQueryDto): ReceivablesFilter {
  return {
    legalEntityId: query.legalEntityId,
    siteId: query.siteId,
    customerId: query.customerId,
    bucket: query.bucket,
    overdueOnly: query.overdueOnly || undefined,
    creditOnly: query.creditOnly || undefined,
    minOutstanding: query.minOutstanding,
    dueFrom: query.dueFrom,
    dueTo: query.dueTo,
    customerType: query.customerType,
    search: query.search?.trim() || undefined,
    flag: query.flag,
    dunningLevel: query.dunningLevel,
    dunningBlocked: query.dunningBlocked || undefined,
    followUpDue: query.followUpDue || undefined,
  };
}

function clampLimit(limit: number | undefined): number {
  return Math.min(Math.max(limit ?? DEFAULT_LIMIT, 1), GLOBAL_LIST_LIMIT_MAX);
}

/** Open items per invoice and per customer (AUT-1075). Balances come from the shared AUT-1074 balance helpers. */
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
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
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
    const dunning = await isDunningEnabled(this.prisma, tenantId);
    const applied = dunning
      ? filter
      : { ...filter, dunningLevel: undefined, dunningBlocked: undefined };
    return {
      scope: { tenantId, activeSiteId, siteIds, dunning },
      context: { tenantId, siteIds, today: viennaToday(now), filter: applied },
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
        context.today,
      ),
      sortField,
      direction,
    };
  }

  /** Display rows with their mark; level and block only while dunning is on. */
  private async rowItems(
    scope: Scope,
    today: string,
    page: readonly OpenBalance[],
  ): Promise<OpenItem[]> {
    const flags = await loadReceivableFlags(this.prisma, scope.tenantId, today);
    const items = (await withDisplay(this.prisma, scope.tenantId, page)).map(
      (item) => ({ ...item, flag: flags.get(item.id) }),
    );
    if (!scope.dunning) return items;
    const marks = await loadDunningMarks(
      this.prisma,
      scope.tenantId,
      items,
      today,
    );
    return items.map((item) => ({ ...item, dunning: marks.get(item.id) }));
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
    const kind = sortKind(sort.field);
    const after = decodeKeyset(query.cursor, binding, kind);
    const balances = listableBalances(
      await loadOpenBalances(this.prisma, context),
      context.filter.creditOnly,
    );
    // Names are only needed for every row when they order the list.
    const customers =
      sort.field === 'customer'
        ? await loadCustomerLabels(this.prisma, scope.tenantId, [
            ...new Set(balances.map((balance) => balance.customerId)),
          ])
        : undefined;
    const sortValue = (item: OpenBalance) =>
      itemSortValue(sort, item, customers);
    const rows = keysetPage(
      balances,
      (item) => ({ value: sortValue(item), id: item.id }),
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
      nextCursor(binding, sortValue(last), last.id),
    );
    const items = await this.rowItems(scope, context.today, page);
    return {
      data: items.map(toRowDto),
      meta: {
        hasNextPage,
        limit,
        totalCount: balances.length,
        nextCursor: next,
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
    const after = decodeKeyset(query.cursor, binding, 'amount');
    const balances = await loadOpenBalances(this.prisma, context);
    // AUT-3368: no per-customer figures for the walk-in customer; its invoices stay in the item list.
    const walkIn = await this.prisma.customer.findFirst({
      where: { tenant_id: scope.tenantId, is_walk_in: true },
      select: { id: true },
    });
    const rows = keysetPage(
      aggregateByCustomer(
        balances.filter((balance) => balance.customerId !== walkIn?.id),
        context.today,
      ),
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
    const pageIds = page.map((row) => row.id);
    const [labels, reach] = await Promise.all([
      loadCustomerLabels(this.prisma, scope.tenantId, pageIds),
      loadCustomerReach(this.prisma, scope.tenantId, pageIds),
    ]);
    return {
      data: page.map((row) =>
        toCustomerDto(row, labels.get(row.id), reach.get(row.id)),
      ),
      meta: { hasNextPage, limit, nextCursor: next },
    };
  }

  async summary(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<ReceivablesSummaryDto> {
    const { context } = await this.resolveContext(toFilter(query), now);
    const balances = await loadOpenBalances(this.prisma, context);
    const {
      buckets: summaries,
      nonEurInvoiceCount: nonEur,
      creditTotal,
      creditInvoiceCount,
    } = summarizeBuckets(balances);
    const flags = await loadReceivableFlags(
      this.prisma,
      context.tenantId,
      context.today,
    );
    const disputed = new Set(
      [...flags].filter(([, f]) => f.kind === 'COMPLAINT').map(([id]) => id),
    );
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
      totalDisputed: money(sumOutstandingOf(balances, disputed)),
      invoiceCount: buckets.reduce((acc, b) => acc + b.invoiceCount, 0),
      nonEurInvoiceCount: nonEur,
      totalCustomerCredit: money(creditTotal),
      creditInvoiceCount,
      buckets,
      ...(context.filter.customerId
        ? {
            customerCredit: await sumCustomerCredit(
              this.prisma,
              context.tenantId,
              context.filter.customerId,
              context.filter.siteId ? [context.filter.siteId] : context.siteIds,
            ),
          }
        : {}),
    };
  }

  /** Same filters and default sort as the list. Refuses instead of cutting the file off above `CSV_MAX_ROWS`. */
  async exportCsv(
    query: ReceivablesFilterQueryDto,
    now: Date = new Date(),
  ): Promise<string> {
    const { scope, context } = await this.resolveContext(toFilter(query), now);
    const sort = resolveReceivablesSort(undefined, undefined);
    const balances = listableBalances(
      await loadOpenBalances(this.prisma, context),
      context.filter.creditOnly,
    );
    if (balances.length > CSV_MAX_ROWS) {
      throw new UnprocessableEntityException({
        code: 'RECEIVABLES_EXPORT_TOO_LARGE',
        message:
          'The export has more than 50000 open items. Narrow the filters.',
      });
    }
    const rows = keysetPage(
      balances,
      (item) => ({ value: itemSortValue(sort, item), id: item.id }),
      sortKind(sort.field),
      physicalDirection(sort),
      null,
      balances.length,
    );
    const items = await withDisplay(this.prisma, scope.tenantId, rows);
    return receivablesCsv(items.map(toRowDto));
  }
}
