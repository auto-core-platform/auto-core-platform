import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  InventoryCountStatus,
  Prisma,
  StockAdjustmentReason,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { InventoryCountProtocolDto } from './dto/inventory-count-protocol.dto.js';
import { InventoryCountCostService } from './inventory-count-cost.service.js';
import { compareCountLineOrder } from './inventory-count-line-order.js';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';
import {
  buildProtocolLines,
  type ProtocolLineInput,
  type ProtocolValuation,
  type ProtocolValue,
} from './inventory-count-protocol.js';
import {
  INVENTORY_COUNT_ACTOR_INCLUDE,
  INVENTORY_COUNT_INCLUDE,
  lineCostKey,
} from './inventory-count-serializer.js';
import {
  invalidCountState,
  type CountAccess,
} from './inventory-count-transitions.js';

const PROTOCOL_INCLUDE = {
  ...INVENTORY_COUNT_ACTOR_INCLUDE,
  site: {
    select: { name: true, legal_entity: { select: { name: true } } },
  },
  lines: {
    include: {
      ...INVENTORY_COUNT_INCLUDE.lines.include,
      catalog_item: { select: { sku: true, name: true, unit: true } },
    },
  },
} satisfies Prisma.InventoryCountInclude;

type ProtocolCount = Prisma.InventoryCountGetPayload<{
  include: typeof PROTOCOL_INCLUDE;
}>;
type ProtocolCountLine = ProtocolCount['lines'][number];
/** Unit value by line id. */
type Values = ReadonlyMap<string, ProtocolValue>;

/** AUT-3164: the stocktake protocol as a standalone record for accounting and audit. */
@Injectable()
export class InventoryCountProtocolService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(InventoryCountPostingService)
    private readonly posting: InventoryCountPostingService,
    @Inject(InventoryCountCostService)
    private readonly costs: InventoryCountCostService,
    @Inject(PermissionResolver)
    private readonly permissions: PermissionResolver,
  ) {}

  async protocol(id: string): Promise<InventoryCountProtocolDto> {
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const access: CountAccess = { tenantId, siteId };
    const count = await this.prisma.inventoryCount.findFirst({
      where: { id, tenant_id: tenantId, site_id: siteId },
      include: PROTOCOL_INCLUDE,
    });
    if (!count) {
      throw new NotFoundException(`Inventory count ${id} not found`);
    }
    if (
      count.status !== InventoryCountStatus.COMPLETED &&
      count.status !== InventoryCountStatus.POSTED
    ) {
      throw invalidCountState(count.status);
    }
    const valuesVisible = await this.canSeeValues();
    const states = await this.posting.lineStates(
      access,
      id,
      count.status,
      count.count_number,
    );
    const valuation = valuationOf(count);
    const values = valuesVisible
      ? await this.lineValues(access, count, valuation)
      : new Map<string, ProtocolValue>();
    const inputs = [...count.lines]
      .sort((left, right) =>
        compareCountLineOrder(orderKey(left), orderKey(right)),
      )
      .map((line): ProtocolLineInput => ({
        lineId: line.id,
        locationCode: line.location.code,
        sku: line.catalog_item.sku,
        itemName: line.catalog_item.name,
        unit: line.catalog_item.unit,
        expectedQty:
          states.get(line.id)?.onHandAtCount ?? line.expected_qty_snapshot,
        countedQty: line.counted_qty,
        difference: states.get(line.id)?.difference ?? null,
        value: values.get(line.id) ?? null,
        entries: [...line.entries].reverse().map((entry) => ({
          assumedZero: entry.assumed_zero,
          countedByName: resolveActorLabel(entry.counted_by, tenantId),
          countedAt: entry.counted_at,
        })),
        recountMissing: line.recount_missed,
      }));
    return {
      ...headerOf(count),
      valuation,
      valuesVisible,
      ...buildProtocolLines(inputs, { valuesVisible, valuation }),
    };
  }

  /** Purchase prices: the right to purchase cost, or the accounting read right on stocktake values. */
  private async canSeeValues(): Promise<boolean> {
    const holds = (
      permission: 'vehicle_stock.cost.read' | 'stock.count.value.read',
    ) =>
      callerHoldsPermission(this.tenantContext, this.permissions, permission);
    return (
      (await holds('stock.count.value.read')) ||
      (await holds('vehicle_stock.cost.read'))
    );
  }

  private async lineValues(
    access: CountAccess,
    count: ProtocolCount,
    valuation: ProtocolValuation,
  ): Promise<Values> {
    if (valuation === 'FIXED') {
      return new Map(
        count.lines.flatMap((line) =>
          line.posted_unit_value && line.posted_value_source
            ? [
                [
                  line.id,
                  {
                    unitValue: line.posted_unit_value,
                    valueSource: line.posted_value_source,
                  },
                ] as const,
              ]
            : [],
        ),
      );
    }
    const byKey =
      valuation === 'NOT_RECORDED'
        ? await this.bookedValues(access, count.count_number)
        : await this.currentValues(access, count.lines);
    return new Map(
      count.lines.flatMap((line) => {
        const value = byKey.get(
          lineCostKey(line.catalog_item_id, line.location_id),
        );
        return value ? [[line.id, value] as const] : [];
      }),
    );
  }

  private async currentValues(
    access: CountAccess,
    lines: readonly ProtocolCountLine[],
  ): Promise<Values> {
    const resolved = await this.costs.resolve(
      this.prisma,
      access.tenantId,
      access.siteId,
      lines.map((line) => line.catalog_item_id),
    );
    return new Map(
      lines.flatMap((line) => {
        const cost = resolved.get(line.catalog_item_id);
        return cost
          ? [
              [
                lineCostKey(line.catalog_item_id, line.location_id),
                { unitValue: cost.unitCost, valueSource: cost.valueSource },
              ] as const,
            ]
          : [];
      }),
    );
  }

  /** Values of the booked differences, for counts posted before lines kept their value. */
  private async bookedValues(
    access: CountAccess,
    countNumber: string,
  ): Promise<Values> {
    const booked = await this.prisma.inventoryTransaction.findMany({
      where: {
        tenant_id: access.tenantId,
        site_id: access.siteId,
        reference_id: countNumber,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      },
      select: {
        item_id: true,
        location_id: true,
        cost_basis: true,
        value_source: true,
      },
    });
    return new Map(
      booked.flatMap((row) =>
        row.cost_basis && row.value_source
          ? [
              [
                lineCostKey(row.item_id, row.location_id),
                { unitValue: row.cost_basis, valueSource: row.value_source },
              ] as const,
            ]
          : [],
      ),
    );
  }
}

function orderKey(line: ProtocolCountLine) {
  return {
    id: line.id,
    binCode: line.location.code,
    sku: line.catalog_item.sku,
  };
}

function valuationOf(count: ProtocolCount): ProtocolValuation {
  if (count.status !== InventoryCountStatus.POSTED) return 'PROVISIONAL';
  return count.lines.some((line) => line.posted_unit_value !== null)
    ? 'FIXED'
    : 'NOT_RECORDED';
}

function headerOf(count: ProtocolCount) {
  const actor = (user: Parameters<typeof resolveActorLabel>[0]) =>
    resolveActorLabel(user, count.tenant_id);
  const counters = count.lines.flatMap((line) =>
    line.entries
      .filter((entry) => !entry.assumed_zero)
      .map((entry) => resolveActorLabel(entry.counted_by, count.tenant_id)),
  );
  return {
    countNumber: count.count_number,
    description: count.description,
    status: count.status,
    companyName: count.site.legal_entity.name,
    siteName: count.site.name,
    scope: count.scope,
    rootLocationCode: count.root_location?.code ?? null,
    itemCount: count.item_ids.length,
    effectiveDate: count.effective_date.toISOString().slice(0, 10),
    openedAt: count.opened_at?.toISOString() ?? null,
    openedByName: actor(count.opened_by),
    completedAt: count.completed_at?.toISOString() ?? null,
    completedByName: actor(count.completed_by),
    postedAt: count.posted_at?.toISOString() ?? null,
    postedByName: actor(count.posted_by),
    counterNames: [...new Set(counters.filter((name) => name !== null))].sort(),
  };
}
