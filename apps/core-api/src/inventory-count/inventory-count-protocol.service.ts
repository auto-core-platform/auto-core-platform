import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InventoryCountStatus, Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type { InventoryCountProtocolDto } from './dto/inventory-count-protocol.dto.js';
import {
  findBookedUnitCosts,
  InventoryCountCostService,
  type CountUnitCost,
} from './inventory-count-cost.service.js';
import { compareCountLineOrder } from './inventory-count-line-order.js';
import { InventoryCountPostingService } from './inventory-count-posting.service.js';
import {
  buildProtocolLines,
  type ProtocolLineInput,
  type ProtocolValuation,
  type ProtocolValue,
} from './inventory-count-protocol.js';
import {
  inventoryCountActorInclude,
  inventoryCountInclude,
  lineCostKey,
} from './inventory-count-serializer.js';
import {
  invalidCountState,
  type CountAccess,
} from './inventory-count-transitions.js';

function protocolInclude(tenantId: string) {
  return {
    ...inventoryCountActorInclude(tenantId),
    item_values: true,
    site: {
      select: { name: true, legal_entity: { select: { name: true } } },
    },
    lines: {
      include: {
        ...inventoryCountInclude(tenantId).lines.include,
        catalog_item: { select: { sku: true, name: true, unit: true } },
      },
    },
  } satisfies Prisma.InventoryCountInclude;
}

type ProtocolCount = Prisma.InventoryCountGetPayload<{
  include: ReturnType<typeof protocolInclude>;
}>;
type ProtocolCountLine = ProtocolCount['lines'][number];
/** Unit values by a key: line id, item id or `itemId|locationId`. */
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
      include: protocolInclude(tenantId),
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
        notBooked:
          count.status === InventoryCountStatus.POSTED &&
          line.recount_requested,
      }));
    return {
      ...headerOf(count),
      valuation,
      valuesVisible,
      ...buildProtocolLines(inputs, { valuesVisible, valuation }),
    };
  }

  /**
   * Purchase prices: the right to purchase cost, the accounting read right on stocktake values, or
   * `stock.cost.read`, which also covers the Teiledienst function (AUT-3137).
   */
  private async canSeeValues(): Promise<boolean> {
    const holds = (
      permission:
        | 'vehicle_stock.cost.read'
        | 'stock.count.value.read'
        | 'stock.cost.read',
    ) =>
      callerHoldsPermission(this.tenantContext, this.permissions, permission);
    return (
      (await holds('stock.count.value.read')) ||
      (await holds('vehicle_stock.cost.read')) ||
      (await holds('stock.cost.read'))
    );
  }

  private async lineValues(
    access: CountAccess,
    count: ProtocolCount,
    valuation: ProtocolValuation,
  ): Promise<Values> {
    // NOT_RECORDED: posted before counts kept their values, so only the booked differences are known.
    const byKey =
      valuation === 'NOT_RECORDED'
        ? toProtocolValues(
            await findBookedUnitCosts(this.prisma, access, count.count_number),
          )
        : byLineKey(
            count.lines,
            valuation === 'FIXED'
              ? fixedValues(count)
              : await this.currentValues(access, count.lines),
          );
    return new Map(
      count.lines.flatMap((line) => {
        const value = byKey.get(
          lineCostKey(line.catalog_item_id, line.location_id),
        );
        return value ? [[line.id, value] as const] : [];
      }),
    );
  }

  /** Unit values by item id, as of now. */
  private async currentValues(
    access: CountAccess,
    lines: readonly ProtocolCountLine[],
  ): Promise<Values> {
    return toProtocolValues(
      await this.costs.resolve(
        this.prisma,
        access.tenantId,
        access.siteId,
        lines.map((line) => line.catalog_item_id),
      ),
    );
  }
}

/** Unit values by item id, as fixed at posting. */
function fixedValues(count: ProtocolCount): Values {
  return new Map(
    count.item_values.map((row) => [
      row.catalog_item_id,
      { unitValue: row.unit_value, valueSource: row.value_source },
    ]),
  );
}

/** Spreads per-item values over the lines, keyed by `itemId|locationId`. */
function byLineKey(
  lines: readonly ProtocolCountLine[],
  byItem: Values,
): Values {
  return new Map(
    lines.flatMap((line) => {
      const value = byItem.get(line.catalog_item_id);
      return value
        ? [
            [
              lineCostKey(line.catalog_item_id, line.location_id),
              value,
            ] as const,
          ]
        : [];
    }),
  );
}

function toProtocolValues(costs: ReadonlyMap<string, CountUnitCost>): Values {
  return new Map(
    [...costs].map(([key, cost]) => [
      key,
      { unitValue: cost.unitCost, valueSource: cost.valueSource },
    ]),
  );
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
  return count.item_values.length > 0 ? 'FIXED' : 'NOT_RECORDED';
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
    postingDate: count.posting_date?.toISOString().slice(0, 10) ?? null,
    postedByName: actor(count.posted_by),
    counterNames: [...new Set(counters.filter((name) => name !== null))].sort(),
  };
}
