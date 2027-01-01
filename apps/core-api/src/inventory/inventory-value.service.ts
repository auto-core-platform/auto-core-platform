import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { viennaDayStart } from '../cash-register/austria/register-periods.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { chunkArray } from '../common/utils/promise.util.js';
import { viennaToday } from '../finance/receivables/receivables-bucket.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { addCalendarDays } from '../sales/helpers/invoice-number.helpers.js';
import type {
  InventoryValueQueryDto,
  InventoryValueReportDto,
} from './dto/inventory-value.dto.js';
import {
  addBackdatedRows,
  buildValueLines,
  replayPoolsInBatches,
  sumLateDifferences,
  sumValues,
  type ValueLine,
} from './inventory-value.calc.js';
import {
  findBackdatedRows,
  findLateCountRows,
} from './inventory-value-late-counts.js';
import type { ValuationState } from './inventory-valuation.math.js';
import {
  createRevaluationReplay,
  REVALUATION_REPLAY_ORDER,
} from './inventory-valuation-replay.js';

const ITEM_CHUNK = 5_000;
const LEDGER_BATCH = 5_000;

type ItemLabel = { id: string; sku: string; name: string; unit: string };

function stichtag(requested: string | undefined, today: string): string {
  const date = requested ?? today;
  if (date > today) {
    throw new BadRequestException('date must not be in the future');
  }
  return date;
}

function toLateDto(
  late: ReturnType<typeof sumLateDifferences>,
): InventoryValueReportDto['lateCountDifferences'] {
  return (
    late && {
      quantity: late.quantity.toString(),
      value: late.value.toFixed(2),
      unvaluedCount: late.unvaluedCount,
    }
  );
}

/** Report rows, by item name and then part number. */
function toRows(
  lines: readonly ValueLine[],
  items: ReadonlyMap<string, ItemLabel>,
): InventoryValueReportDto['rows'] {
  return lines
    .map((line) => {
      const item = items.get(line.itemId);
      return {
        itemId: line.itemId,
        sku: item?.sku ?? '',
        name: item?.name ?? '',
        unit: item?.unit ?? '',
        quantity: line.quantity.toString(),
        averageUnitCost: line.averageUnitCost?.toFixed(4) ?? null,
        value: line.value?.toFixed(2) ?? null,
        stockQuantity: line.stockQuantity.toString(),
      };
    })
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name, 'de') || a.sku.localeCompare(b.sku),
    );
}

interface Scope {
  tenantId: string;
  legalEntityId: string;
  legalEntities: { id: string; name: string }[];
  /** All sites of the legal entity (the pool spans them). */
  entitySiteIds: string[];
  /** Sites of the legal entity the member may select. */
  sites: { id: string; name: string }[];
  /** The member works at every active site of the legal entity. */
  coversEntity: boolean;
  /** Without a chosen site: all sites, closed ones too, or only the member's. */
  stockSiteIds: string[];
}

/** Stock value at a Stichtag (AUT-3146). Read only. */
@Injectable()
export class InventoryValueService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async report(
    query: InventoryValueQueryDto,
    now: Date = new Date(),
  ): Promise<InventoryValueReportDto> {
    const today = viennaToday(now);
    const date = stichtag(query.date, today);
    const scope = await this.resolveScope(query);
    const siteId = query.siteId ?? null;
    const stockSiteIds = siteId ? [siteId] : scope.stockSiteIds;
    const cutoff = viennaDayStart(addCalendarDays(date, 1));

    const stock = await this.stockAt(scope.tenantId, stockSiteIds, cutoff);
    const pools =
      date === today
        ? await this.currentPools(scope)
        : await this.poolsAt(scope, cutoff);
    const past = { siteIds: stockSiteIds, date, cutoff };
    const lines = addBackdatedRows(
      buildValueLines(pools, stock, siteId !== null || !scope.coversEntity),
      date === today
        ? []
        : await findBackdatedRows(this.prisma, {
            tenantId: scope.tenantId,
            ...past,
          }),
    );
    const items = await this.itemsById(
      scope.tenantId,
      lines.map((line) => line.itemId),
    );
    const late =
      date === today ? null : await this.lateDifferences(scope.tenantId, past);
    const total = sumValues(lines.map((line) => line.value));

    return {
      date,
      today,
      legalEntityId: scope.legalEntityId,
      siteId,
      legalEntities: scope.legalEntities,
      sites: scope.sites,
      rows: toRows(lines, items),
      totalValue: total.toFixed(2),
      unvaluedCount: lines.filter((line) => line.averageUnitCost === null)
        .length,
      lateCountDifferences: toLateDto(late),
      totalValueWithLate: total.add(late?.value ?? 0).toFixed(2),
    };
  }

  private async lateDifferences(
    tenantId: string,
    input: { siteIds: string[]; date: string; cutoff: Date },
  ) {
    return sumLateDifferences(
      await findLateCountRows(this.prisma, { tenantId, ...input }),
    );
  }

  /** Legal entities the member works in; an unknown or foreign entity or site answers 404. */
  private async resolveScope(query: InventoryValueQueryDto): Promise<Scope> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const memberSites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: memberSiteIds } },
      select: {
        id: true,
        name: true,
        legal_entity_id: true,
        legal_entity: { select: { name: true } },
      },
      orderBy: { name: 'asc' },
    });
    const entities = new Map(
      memberSites.map((s) => [s.legal_entity_id, s.legal_entity.name]),
    );
    const activeSiteId = await this.siteContext.resolveSiteId();
    const legalEntityId =
      query.legalEntityId ??
      memberSites.find((s) => s.id === activeSiteId)?.legal_entity_id ??
      memberSites[0]?.legal_entity_id;
    if (!legalEntityId || !entities.has(legalEntityId)) {
      throw new NotFoundException();
    }
    const sites = memberSites
      .filter((s) => s.legal_entity_id === legalEntityId)
      .map((s) => ({ id: s.id, name: s.name }));
    if (query.siteId && !sites.some((s) => s.id === query.siteId)) {
      throw new NotFoundException();
    }
    const entitySites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      select: { id: true, is_active: true },
    });
    const entitySiteIds = entitySites.map((s) => s.id);
    const memberIds = sites.map((s) => s.id);
    const coversEntity = entitySites.every(
      (s) => !s.is_active || memberIds.includes(s.id),
    );
    return {
      tenantId,
      legalEntityId,
      legalEntities: [...entities]
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'de')),
      entitySiteIds,
      sites,
      coversEntity,
      stockSiteIds: coversEntity ? entitySiteIds : memberIds,
    };
  }

  private async stockAt(
    tenantId: string,
    siteIds: string[],
    cutoff: Date,
  ): Promise<Map<string, Prisma.Decimal>> {
    const groups = await this.prisma.inventoryTransaction.groupBy({
      by: ['item_id'],
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        createdAt: { lt: cutoff },
      },
      _sum: { quantity: true },
    });
    return new Map(
      groups.map((g) => [g.item_id, g._sum.quantity ?? new Prisma.Decimal(0)]),
    );
  }

  /** Today: the persisted pool, which every booking keeps up to date. */
  private async currentPools(
    scope: Scope,
  ): Promise<Map<string, ValuationState>> {
    const rows = await this.prisma.inventoryValuation.findMany({
      where: {
        tenant_id: scope.tenantId,
        legal_entity_id: scope.legalEntityId,
      },
      select: {
        catalog_item_id: true,
        average_unit_cost: true,
        valued_quantity: true,
      },
    });
    return new Map(
      rows.map((row) => [
        row.catalog_item_id,
        {
          averageUnitCost: row.average_unit_cost,
          valuedQuantity: row.valued_quantity,
        },
      ]),
    );
  }

  /** A past Stichtag: replayed from the ledger, batch by batch. */
  private async poolsAt(
    scope: Scope,
    cutoff: Date,
  ): Promise<Map<string, ValuationState>> {
    const revaluations = await this.prisma.inventoryRevaluation.findMany({
      where: {
        tenant_id: scope.tenantId,
        legal_entity_id: scope.legalEntityId,
        createdAt: { lt: cutoff },
      },
      orderBy: REVALUATION_REPLAY_ORDER,
    });
    return replayPoolsInBatches(
      (after) =>
        this.prisma.inventoryTransaction.findMany({
          where: {
            tenant_id: scope.tenantId,
            site_id: { in: scope.entitySiteIds },
            createdAt: { lt: cutoff },
            ...(after === null ? {} : { seq: { gt: after } }),
          },
          orderBy: { seq: 'asc' },
          take: LEDGER_BATCH,
          select: {
            seq: true,
            item_id: true,
            type: true,
            quantity: true,
            cost_basis: true,
            note: true,
            reference_id: true,
            reversal_of_transaction_id: true,
          },
        }),
      LEDGER_BATCH,
      createRevaluationReplay(revaluations, (row) => row.catalog_item_id),
    );
  }

  private async itemsById(tenantId: string, ids: string[]) {
    const items = new Map<string, ItemLabel>();
    for (const chunk of chunkArray(ids, ITEM_CHUNK)) {
      const found = await this.prisma.catalogItem.findMany({
        where: { tenant_id: tenantId, id: { in: chunk } },
        select: { id: true, sku: true, name: true, unit: true },
      });
      for (const item of found) items.set(item.id, item);
    }
    return items;
  }
}
