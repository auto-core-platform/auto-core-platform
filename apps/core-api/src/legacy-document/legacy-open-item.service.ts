import { Injectable } from '@nestjs/common';
import {
  LegacyDocumentType,
  MigrationRunStatus,
  type Prisma,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  legacyOpenItemsCsv,
  toLegacyOpenItemView,
  totalOpenItems,
  type LegacyOpenItemView,
} from './legacy-open-item.view.js';

export type LegacyOpenItemFilter = { overdue?: boolean; customerId?: string };

const ITEM_LIMIT = 10_000;

@Injectable()
export class LegacyOpenItemService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  private async currentItems(
    filter: LegacyOpenItemFilter,
  ): Promise<{ items: LegacyOpenItemView[]; asOf: string | null }> {
    const tenantId = await this.tenantContext.getTenantId();
    const today = viennaIsoDay(new Date());
    // The current snapshot is the applied one that no newer run superseded.
    const where: Prisma.LegacyDocumentWhereInput = {
      tenant_id: tenantId,
      doc_type: LegacyDocumentType.OPEN_ITEM,
      superseded_by_run_id: null,
      migration_run: { status: MigrationRunStatus.APPLIED },
      ...(filter.customerId ? { customer_id: filter.customerId } : {}),
    };
    const rows = await this.prisma.legacyDocument.findMany({
      where,
      orderBy: [{ due_date: 'asc' }, { doc_no: 'asc' }],
      take: ITEM_LIMIT,
      include: {
        customer: {
          select: {
            id: true,
            company_name: true,
            first_name: true,
            last_name: true,
          },
        },
      },
    });
    const views = rows.map((row) => toLegacyOpenItemView(row, today));
    const asOf = rows.length
      ? ((rows[0].payload_json as { balance_as_of?: string }).balance_as_of ??
        null)
      : null;
    return {
      items: filter.overdue ? views.filter((view) => view.overdue) : views,
      asOf,
    };
  }

  async list(filter: LegacyOpenItemFilter) {
    const { items, asOf } = await this.currentItems(filter);
    return { as_of: asOf, items, totals: totalOpenItems(items) };
  }

  async exportCsv(filter: LegacyOpenItemFilter): Promise<string> {
    return legacyOpenItemsCsv((await this.currentItems(filter)).items);
  }

  /** Net open amount of one customer: the signed sum of the current snapshot's remaining amounts. */
  async customerSummary(customerId: string) {
    const { items, asOf } = await this.currentItems({ customerId });
    const totals = totalOpenItems(items);
    return {
      customer_id: customerId,
      as_of: asOf,
      count: items.length,
      overdue_count: items.filter((item) => item.overdue).length,
      net_open_amount: totals.remaining_amount,
      currency: 'EUR',
    };
  }
}
