import { escapeLike } from '../common/utils/like-escape.util.js';
import { Injectable } from '@nestjs/common';
import { LegacyDocumentType, MigrationRunStatus, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { hasOverdueInvoice } from '../finance/receivables/receivables-items.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  sumToMoney,
  toLegacyOpenItemView,
  type LegacyOpenItemCustomerOption,
  type LegacyOpenItemCustomerTotal,
  type LegacyOpenItemView,
} from './legacy-open-item.view.js';
import {
  legacyOpenItemCsvLabels,
  legacyOpenItemCsvLine,
  legacyOpenItemsCsvHeader,
} from './legacy-open-item-csv.js';
import {
  legalEntitySummaries,
  oldestSnapshotDay,
  snapshotDays,
} from './legacy-open-item-entities.js';
import {
  DEFAULT_DISPLAY_LANGUAGE,
  type DisplayLanguage,
} from '../common/i18n/display-language.js';

export type LegacyOpenItemFilter = {
  overdue?: boolean;
  /** Show items with remaining 0.00 as well; hidden by default. */
  includeSettled?: boolean;
  customerId?: string;
  legalEntityId?: string;
  search?: string;
};
export type LegacyOpenItemPage = { page: number; pageSize: number };

const EXPORT_CHUNK = 1000;

/** Same order for the list and the CSV export (NULLS LAST for due_date on PostgreSQL ascending). */
const LIST_ORDER_BY: Prisma.LegacyDocumentOrderByWithRelationInput[] = [
  { due_date: 'asc' },
  { doc_no: 'asc' },
  { id: 'asc' },
];

const CUSTOMER_SELECT = {
  select: { id: true, company_name: true, first_name: true, last_name: true },
} as const;

const ITEM_INCLUDE = {
  customer: CUSTOMER_SELECT,
  legal_entity: { select: { name: true } },
} as const;

/** Receivable whose earliest open instalment, else its due date, lies before today. */
function overdueWhere(today: string): Prisma.LegacyDocumentWhereInput {
  const before = { lt: new Date(`${today}T00:00:00.000Z`) };
  return {
    remaining_amount: { gt: new Prisma.Decimal(0) },
    AND: [
      {
        OR: [
          { instalment_due_date: before },
          { instalment_due_date: null, due_date: before },
        ],
      },
    ],
  };
}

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

/** Doc-no prefix, or every search term found in the customer's company, first or last name. */
export function legacyOpenItemSearchWhere(
  tenantId: string,
  search: string | undefined,
): Prisma.LegacyDocumentWhereInput {
  const terms = (search ?? '').trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) {
    return {};
  }
  const contains = (
    field: 'company_name' | 'first_name' | 'last_name',
    term: string,
  ) => ({
    [field]: { contains: escapeLike(term), mode: 'insensitive' as const },
  });
  return {
    OR: [
      {
        doc_no: {
          startsWith: escapeLike(terms.join(' ')),
          mode: 'insensitive',
        },
      },
      {
        customer: {
          tenant_id: tenantId,
          AND: terms.map((term) => ({
            OR: [
              contains('company_name', term),
              contains('first_name', term),
              contains('last_name', term),
            ],
          })),
        },
      },
    ],
  };
}

@Injectable()
export class LegacyOpenItemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** The current snapshot is the applied one that no newer run superseded. */
  private currentWhere(
    tenantId: string,
    filter: LegacyOpenItemFilter,
    today: string,
  ): Prisma.LegacyDocumentWhereInput {
    return {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      superseded_by_run_id: null,
      migration_run: { status: MigrationRunStatus.APPLIED },
      ...(filter.customerId ? { customer_id: filter.customerId } : {}),
      ...(filter.legalEntityId
        ? { legal_entity_id: filter.legalEntityId }
        : {}),
      ...legacyOpenItemSearchWhere(tenantId, filter.search),
      ...(filter.includeSettled
        ? {}
        : { remaining_amount: { not: new Prisma.Decimal(0) } }),
      ...(filter.overdue ? overdueWhere(today) : {}),
    };
  }

  private async scope(filter: LegacyOpenItemFilter) {
    const tenantId = await this.tenantContext.getTenantId();
    const today = viennaIsoDay(new Date());
    return {
      tenantId,
      today,
      where: this.currentWhere(tenantId, filter, today),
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

  private async groupByCustomer(
    where: Prisma.LegacyDocumentWhereInput,
  ): Promise<LegacyOpenItemCustomerTotal[]> {
    const groups = await this.prisma.legacyDocument.groupBy({
      by: ['customer_id'],
      where,
      _sum: { remaining_amount: true },
      _count: { _all: true },
    });
    const names = await this.customerNames(
      groups.flatMap((group) => (group.customer_id ? [group.customer_id] : [])),
    );
    return groups
      .map((group) => ({
        customer_id: group.customer_id,
        customer_name: names.get(group.customer_id ?? '') ?? '',
        count: group._count._all,
        remaining_amount: sumToMoney(group._sum.remaining_amount),
      }))
      .sort((a, b) => a.customer_name.localeCompare(b.customer_name));
  }

  async list(filter: LegacyOpenItemFilter, paging: LegacyOpenItemPage) {
    const { tenantId, today, where } = await this.scope(filter);
    const all = this.currentWhere(tenantId, { includeSettled: true }, today);
    const [rows, total, sum, byCustomer, options, legalEntities] =
      await Promise.all([
        this.prisma.legacyDocument.findMany({
          where,
          orderBy: LIST_ORDER_BY,
          skip: (paging.page - 1) * paging.pageSize,
          take: paging.pageSize,
          include: ITEM_INCLUDE,
        }),
        this.prisma.legacyDocument.count({ where }),
        this.prisma.legacyDocument.aggregate({
          where,
          _sum: { remaining_amount: true },
        }),
        this.groupByCustomer(where),
        this.groupByCustomer(all),
        legalEntitySummaries(this.prisma, tenantId, all, where),
      ]);
    const customers: LegacyOpenItemCustomerOption[] = options.flatMap(
      (option) =>
        option.customer_id
          ? [
              {
                customer_id: option.customer_id,
                customer_name: option.customer_name,
              },
            ]
          : [],
    );
    return {
      as_of: oldestSnapshotDay(legalEntities).as_of,
      legal_entities: legalEntities,
      items: rows.map((row) => toLegacyOpenItemView(row, today)),
      page: paging.page,
      page_size: paging.pageSize,
      total,
      totals: {
        remaining_amount: sumToMoney(sum._sum.remaining_amount),
        by_customer: byCustomer,
      },
      customers,
    };
  }

  /** CSV of the whole filtered snapshot, read in chunks in list order. */
  async *exportCsv(
    filter: LegacyOpenItemFilter,
    locale?: DisplayLanguage,
  ): AsyncGenerator<string> {
    const { tenantId, today, where } = await this.scope(filter);
    const labels = legacyOpenItemCsvLabels(
      locale ?? (await this.exportLocale()),
    );
    // The column follows the whole snapshot, like the screen, not the filtered rows.
    const entities = await this.prisma.legacyDocument.groupBy({
      by: ['legal_entity_id'],
      where: this.currentWhere(tenantId, { includeSettled: true }, today),
    });
    const withEntity = entities.length > 1;
    yield legacyOpenItemsCsvHeader(labels, withEntity);
    for (let offset = 0; ; offset += EXPORT_CHUNK) {
      const rows = await this.prisma.legacyDocument.findMany({
        where,
        orderBy: LIST_ORDER_BY,
        skip: offset,
        take: EXPORT_CHUNK,
        include: ITEM_INCLUDE,
      });
      for (const row of rows) {
        yield legacyOpenItemCsvLine(
          toLegacyOpenItemView(row, today),
          labels,
          withEntity,
        );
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
   * Whether the customer has anything overdue, in the legacy snapshot or in ACP invoices; one yes/no for
   * both and no amounts, safe for every role with customer access.
   */
  async customerOverdueFlag(customerId: string) {
    const { tenantId, today, where } = await this.scope({
      customerId,
      overdue: true,
      includeSettled: true,
    });
    const hasOverdue =
      (await this.prisma.legacyDocument.count({ where })) > 0 ||
      (await hasOverdueInvoice(this.prisma, tenantId, customerId, today));
    return { customer_id: customerId, has_overdue: hasOverdue };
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
    const [count, overdueCount, sum, days] = await Promise.all([
      this.prisma.legacyDocument.count({ where }),
      this.prisma.legacyDocument.count({ where: overdueWhere }),
      this.prisma.legacyDocument.aggregate({
        where,
        _sum: { remaining_amount: true },
      }),
      snapshotDays(this.prisma, where),
    ]);
    return {
      customer_id: customerId,
      ...oldestSnapshotDay(days),
      count,
      overdue_count: overdueCount,
      net_open_amount: sumToMoney(sum._sum.remaining_amount),
      currency: 'EUR',
    };
  }
}

export type { LegacyOpenItemView };
