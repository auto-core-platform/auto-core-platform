import { Injectable } from '@nestjs/common';
import { MigrationRunStatus, Prisma } from '@prisma/client';
import { escapeLike } from '../common/utils/like-escape.util.js';
import { nameWhere } from '../customer/customer-search-where.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { OPEN_ITEMS_CLOSURE_KIND } from '../import/legacy-open-item-closure.kind.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { customerIdsWithOverdueInvoice } from '../finance/receivables/receivables-items.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  overdueCentsOf,
  sumToMoney,
  toLegacyOpenItemView,
  type LegacyOpenItemView,
} from './legacy-open-item.view.js';
import { formatMoneyFromCents } from '../import/migration-money.util.js';
import {
  legacyOpenItemCsvLabels,
  legacyOpenItemCsvLine,
  legacyOpenItemsCsvHeader,
} from './legacy-open-item-csv.js';
import {
  legacyOpenItemAging,
  legacyOpenItemOverdueWhere,
  type LegacyOpenItemAgeBucket,
} from './legacy-open-item-aging.js';
import {
  DEFAULT_ORDER_BY,
  remainingOrderBy,
  SORT_KEY_SELECT,
  sortedOpenItemIds,
  type LegacyOpenItemSortDirection,
  type LegacyOpenItemSortField,
} from './legacy-open-item-sort.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';
import {
  currentSnapshotWhere,
  findSimilarCustomerIds,
  legacyOpenItemSearchWhere,
} from './legacy-open-item-search-where.js';

export type LegacyOpenItemFilter = {
  overdue?: boolean;
  /** Show items with remaining 0.00 as well; hidden by default. */
  includeSettled?: boolean;
  customerId?: string;
  search?: string;
  /** Only overdue items of one age group. */
  bucket?: LegacyOpenItemAgeBucket;
  sort?: LegacyOpenItemSortField;
  direction?: LegacyOpenItemSortDirection;
};
export type LegacyOpenItemPage = { page: number; pageSize: number };

const EXPORT_CHUNK = 1000;
/** Most options the customer filter shows at once; typing narrows further. */
export const CUSTOMER_OPTION_LIMIT = 20;

const CUSTOMER_SELECT = {
  select: { id: true, company_name: true, first_name: true, last_name: true },
} as const;

function customerLabel(
  customer: {
    company_name: string | null;
    first_name: string | null;
    last_name: string | null;
  } | null,
): string {
  if (!customer) {
    return '';
  }
  return (
    customer.company_name?.trim() ||
    [customer.first_name, customer.last_name].filter(Boolean).join(' ')
  );
}

/** Snapshot date carried by an imported legacy row. */
function balanceAsOf(
  row: { payload_json: Prisma.JsonValue } | null,
): string | null {
  return (
    (row?.payload_json as { balance_as_of?: string } | null)?.balance_as_of ??
    null
  );
}

@Injectable()
export class LegacyOpenItemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  private currentWhere(
    tenantId: string,
    filter: LegacyOpenItemFilter,
    today: string,
    similarCustomerIds?: string[],
  ): Prisma.LegacyDocumentWhereInput {
    return {
      ...currentSnapshotWhere(tenantId),
      ...(filter.customerId ? { customer_id: filter.customerId } : {}),
      ...legacyOpenItemSearchWhere(tenantId, filter.search, similarCustomerIds),
      ...(filter.includeSettled
        ? {}
        : { remaining_amount: { not: new Prisma.Decimal(0) } }),
      ...(filter.overdue || filter.bucket
        ? legacyOpenItemOverdueWhere(today, filter.bucket)
        : {}),
    };
  }

  private async scope(filter: LegacyOpenItemFilter) {
    const tenantId = await this.tenantContext.getTenantId();
    const today = viennaIsoDay(new Date());
    const similar = await findSimilarCustomerIds(
      this.prisma,
      tenantId,
      filter.search,
    );
    return {
      tenantId,
      today,
      similar,
      where: this.currentWhere(tenantId, filter, today, similar),
    };
  }

  /** Reads slices of the filtered snapshot in the chosen order; list and CSV export share it. */
  private async pageReader(
    where: Prisma.LegacyDocumentWhereInput,
    { sort, direction = 'asc' }: LegacyOpenItemFilter,
  ) {
    const include = { customer: CUSTOMER_SELECT };
    if (!sort || sort === 'remaining') {
      const orderBy = sort ? remainingOrderBy(direction) : DEFAULT_ORDER_BY;
      return (skip: number, take: number) =>
        this.prisma.legacyDocument.findMany({
          where,
          orderBy,
          skip,
          take,
          include,
        });
    }
    const keys = await this.prisma.legacyDocument.findMany({
      where,
      select: SORT_KEY_SELECT,
    });
    const ids = sortedOpenItemIds(keys, sort, direction);
    return async (skip: number, take: number) => {
      const wanted = ids.slice(skip, skip + take);
      const rows = await this.prisma.legacyDocument.findMany({
        where: { ...where, id: { in: wanted } },
        include,
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      return wanted.flatMap((id) => byId.get(id) ?? []);
    };
  }

  private async customerNames(ids: string[]): Promise<Map<string, string>> {
    const tenantId = await this.tenantContext.getTenantId();
    const customers = await this.prisma.customer.findMany({
      where: { tenant_id: tenantId, id: { in: ids } },
      ...CUSTOMER_SELECT,
    });
    return new Map(
      customers.map((customer) => [customer.id, customerLabel(customer)]),
    );
  }

  /** Overdue part per customer, by the same rule as the overall overdue sum. */
  private async overdueCentsByCustomer(
    where: Prisma.LegacyDocumentWhereInput,
    today: string,
  ): Promise<Map<string | null, bigint>> {
    const rows = await this.prisma.legacyDocument.findMany({
      where: { AND: [where, legacyOpenItemOverdueWhere(today)] },
      select: {
        customer_id: true,
        remaining_amount: true,
        payload_json: true,
      },
    });
    const totals = new Map<string | null, bigint>();
    for (const row of rows) {
      totals.set(
        row.customer_id,
        (totals.get(row.customer_id) ?? 0n) + overdueCentsOf(row, today),
      );
    }
    return totals;
  }

  /** One page of per-customer totals of the filtered snapshot, largest open amount first. */
  async customerTotals(
    filter: LegacyOpenItemFilter,
    paging: LegacyOpenItemPage,
  ) {
    const scope = await this.scope(filter);
    const { today, where } = scope;
    const [groups, { asOf, closed, totals, aging }] = await Promise.all([
      this.prisma.legacyDocument.groupBy({
        by: ['customer_id'],
        where,
        _sum: { remaining_amount: true },
        _count: { _all: true },
        orderBy: [
          { _sum: { remaining_amount: 'desc' } },
          { customer_id: 'asc' },
        ],
      }),
      this.summary(filter, scope),
    ]);
    const start = (paging.page - 1) * paging.pageSize;
    const shown = groups.slice(start, start + paging.pageSize);
    const ids = shown.flatMap((group) =>
      group.customer_id ? [group.customer_id] : [],
    );
    const [names, overdue] = await Promise.all([
      this.customerNames(ids),
      this.overdueCentsByCustomer(
        {
          AND: [
            where,
            {
              OR: [
                { customer_id: { in: ids } },
                ...(ids.length < shown.length ? [{ customer_id: null }] : []),
              ],
            },
          ],
        },
        today,
      ),
    ]);
    return {
      as_of: asOf,
      closed,
      items: shown.map((group) => ({
        customer_id: group.customer_id,
        customer_name: names.get(group.customer_id ?? '') ?? '',
        count: group._count._all,
        remaining_amount: sumToMoney(group._sum.remaining_amount),
        overdue_amount: formatMoneyFromCents(
          overdue.get(group.customer_id) ?? 0n,
        ),
      })),
      page: paging.page,
      page_size: paging.pageSize,
      total: groups.length,
      totals,
      aging,
    };
  }

  /**
   * Choices for the customer filter: customers of the current snapshot (settled items included) matching
   * the typed name, or exactly `customerId` to name a preselected one.
   */
  async customerOptions(filter: { search?: string; customerId?: string }) {
    const { tenantId, today } = await this.scope({});
    const rows = await this.prisma.customer.findMany({
      where: {
        tenant_id: tenantId,
        ...(filter.customerId ? { id: filter.customerId } : {}),
        ...nameWhere(escapeLike(filter.search?.trim() ?? '')),
        legacyDocumentsAsCustomer: {
          some: this.currentWhere(tenantId, { includeSettled: true }, today),
        },
      },
      orderBy: [
        { company_name: 'asc' },
        { last_name: 'asc' },
        { first_name: 'asc' },
        { id: 'asc' },
      ],
      take: CUSTOMER_OPTION_LIMIT + 1,
      ...CUSTOMER_SELECT,
    });
    return {
      options: rows.slice(0, CUSTOMER_OPTION_LIMIT).map((customer) => ({
        customer_id: customer.id,
        customer_name: customerLabel(customer),
      })),
      has_more: rows.length > CUSTOMER_OPTION_LIMIT,
    };
  }

  /** Overdue amount of the filtered snapshot over all pages; instalments still to come do not count. */
  private async overdueTotal(
    tenantId: string,
    filter: LegacyOpenItemFilter,
    today: string,
    similarCustomerIds: string[],
  ): Promise<string> {
    const rows = await this.prisma.legacyDocument.findMany({
      where: this.currentWhere(
        tenantId,
        { ...filter, overdue: true },
        today,
        similarCustomerIds,
      ),
      select: { remaining_amount: true, payload_json: true },
    });
    return formatMoneyFromCents(
      rows.reduce((total, row) => total + overdueCentsOf(row, today), 0n),
    );
  }

  private async snapshotAsOf(
    where: Prisma.LegacyDocumentWhereInput,
  ): Promise<string | null> {
    const row = await this.prisma.legacyDocument.findFirst({
      where,
      select: { payload_json: true },
    });
    return balanceAsOf(row);
  }

  private async hasClosure(tenantId: string): Promise<boolean> {
    const closures = await this.prisma.migrationRun.count({
      where: {
        tenant_id: tenantId,
        status: MigrationRunStatus.APPLIED,
        manifest_json: { path: ['kind'], equals: OPEN_ITEMS_CLOSURE_KIND },
      },
    });
    return closures > 0;
  }

  /** Snapshot date and the sums over all pages of the filtered snapshot, shared by both views. */
  private async summary(
    filter: LegacyOpenItemFilter,
    { tenantId, today, similar, where }: Awaited<ReturnType<typeof this.scope>>,
  ) {
    const all = this.currentWhere(tenantId, { includeSettled: true }, today);
    const unaged = this.currentWhere(
      tenantId,
      { customerId: filter.customerId, search: filter.search },
      today,
      similar,
    );
    const [sum, overdueSum, asOf, aging] = await Promise.all([
      this.prisma.legacyDocument.aggregate({
        where,
        _sum: { remaining_amount: true },
      }),
      this.overdueTotal(tenantId, filter, today, similar),
      this.snapshotAsOf(all),
      legacyOpenItemAging(
        (groupWhere) =>
          this.prisma.legacyDocument.findMany({
            where: groupWhere,
            select: { remaining_amount: true, payload_json: true },
          }),
        unaged,
        today,
      ),
    ]);
    return {
      asOf,
      // Without a snapshot the page must tell "closed" from "never imported".
      closed: asOf === null && (await this.hasClosure(tenantId)),
      aging,
      totals: {
        remaining_amount: sumToMoney(sum._sum.remaining_amount),
        overdue_amount: overdueSum,
      },
    };
  }

  async list(filter: LegacyOpenItemFilter, paging: LegacyOpenItemPage) {
    const scope = await this.scope(filter);
    const { today, where } = scope;
    const read = await this.pageReader(where, filter);
    const [rows, total, { asOf, closed, totals, aging }] = await Promise.all([
      read((paging.page - 1) * paging.pageSize, paging.pageSize),
      this.prisma.legacyDocument.count({ where }),
      this.summary(filter, scope),
    ]);
    return {
      as_of: asOf,
      closed,
      items: rows.map((row) => toLegacyOpenItemView(row, today)),
      page: paging.page,
      page_size: paging.pageSize,
      total,
      totals,
      aging,
    };
  }

  /** CSV of the whole filtered snapshot, read in chunks in list order. */
  async *exportCsv(
    filter: LegacyOpenItemFilter,
    locale?: DisplayLanguage,
  ): AsyncGenerator<string> {
    const { today, where } = await this.scope(filter);
    const labels = legacyOpenItemCsvLabels(
      locale ?? (await this.exportLocale()),
    );
    yield legacyOpenItemsCsvHeader(labels);
    const read = await this.pageReader(where, filter);
    for (let offset = 0; ; offset += EXPORT_CHUNK) {
      const rows = await read(offset, EXPORT_CHUNK);
      for (const row of rows) {
        yield legacyOpenItemCsvLine(toLegacyOpenItemView(row, today), labels);
      }
      if (rows.length < EXPORT_CHUNK) {
        return;
      }
    }
  }

  private async exportLocale(): Promise<DisplayLanguage> {
    const userId = this.tenantContext.getAuthenticatedUser()?.userId;
    if (!userId) return DEFAULT_DISPLAY_LANGUAGE;
    const user = await this.prisma.user.findUnique({
      where: { firebaseUid: userId },
      select: { locale: true },
    });
    return user?.locale ?? DEFAULT_DISPLAY_LANGUAGE;
  }

  /**
   * The customers among `customerIds` whose overdue legacy items count, with the snapshot date: only
   * while they still owe money on balance (AUT-2980). The one rule for both overdue flag endpoints.
   */
  private async overdueLegacyAsOf(
    tenantId: string,
    customerIds: string[],
    today: string,
  ): Promise<Map<string | null, string | null>> {
    const overdue = await this.prisma.legacyDocument.findMany({
      where: {
        ...this.currentWhere(
          tenantId,
          { overdue: true, includeSettled: true },
          today,
        ),
        customer_id: { in: customerIds },
      },
      select: { customer_id: true, payload_json: true },
      distinct: ['customer_id'],
    });
    if (overdue.length === 0) return new Map();
    const sums = await this.prisma.legacyDocument.groupBy({
      by: ['customer_id'],
      where: {
        ...this.currentWhere(tenantId, { includeSettled: true }, today),
        customer_id: { in: overdue.map((item) => item.customer_id!) },
      },
      _sum: { remaining_amount: true },
    });
    const owing = new Set(
      sums
        .filter((group) => group._sum.remaining_amount?.gt(0))
        .map((group) => group.customer_id),
    );
    return new Map(
      overdue
        .filter((item) => owing.has(item.customer_id))
        .map((item) => [item.customer_id, balanceAsOf(item)]),
    );
  }

  /**
   * Whether the customer owes something overdue, in the legacy snapshot (net of credits) or in ACP
   * invoices; one yes/no for both and no amounts, safe for every role with customer access. `as_of` is the
   * snapshot date of the legacy balances, set only when legacy items are among the overdue ones (ACP
   * invoices are live).
   */
  async customerOverdueFlag(customerId: string) {
    const { customers } = await this.customerOverdueFlags([customerId]);
    return {
      customer_id: customerId,
      has_overdue: customers.length > 0,
      as_of: customers[0]?.as_of ?? null,
    };
  }

  /** The batched form of the flag for hit lists: those of the asked customers with anything overdue. */
  async customerOverdueFlags(customerIds: string[]) {
    const tenantId = await this.tenantContext.getTenantId();
    const today = viennaIsoDay(new Date());
    const [asOf, invoiced] = await Promise.all([
      this.overdueLegacyAsOf(tenantId, customerIds, today),
      customerIdsWithOverdueInvoice(this.prisma, tenantId, customerIds, today),
    ]);
    const invoicedIds = new Set(invoiced);
    return {
      customers: customerIds
        .filter((id) => asOf.has(id) || invoicedIds.has(id))
        .map((id) => ({ customer_id: id, as_of: asOf.get(id) ?? null })),
    };
  }

  /** Net open amount of one customer: the signed sum of the current snapshot's remaining amounts. */
  async customerSummary(customerId: string) {
    const { tenantId, today, where } = await this.scope({
      customerId,
      includeSettled: true,
    });
    const overdueWhere = this.currentWhere(
      tenantId,
      { customerId, overdue: true, includeSettled: true },
      today,
    );
    const [count, debitCount, overdueCount, sum, asOf] = await Promise.all([
      this.prisma.legacyDocument.count({ where }),
      this.prisma.legacyDocument.count({
        where: { ...where, remaining_amount: { gt: new Prisma.Decimal(0) } },
      }),
      this.prisma.legacyDocument.count({ where: overdueWhere }),
      this.prisma.legacyDocument.aggregate({
        where,
        _sum: { remaining_amount: true },
      }),
      this.snapshotAsOf(where),
    ]);
    return {
      customer_id: customerId,
      as_of: asOf,
      count,
      debit_count: debitCount,
      overdue_count: overdueCount,
      net_open_amount: sumToMoney(sum._sum.remaining_amount),
      currency: 'EUR',
    };
  }
}

export type { LegacyOpenItemView };
