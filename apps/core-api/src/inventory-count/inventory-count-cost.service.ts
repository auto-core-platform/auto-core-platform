import { Injectable } from '@nestjs/common';
import {
  Prisma,
  StockAdjustmentReason,
  StockAdjustmentValueSource,
  TransactionType,
} from '@prisma/client';
import { roundUnitCost } from '../inventory/inventory-valuation.math.js';
import { PrismaService } from '../prisma/prisma.service.js';

import Decimal = Prisma.Decimal;

/** Unit value a stocktake difference is booked at, and where it comes from (AVG or LAST_EK). */
export interface CountUnitCost {
  unitCost: Decimal;
  valueSource: StockAdjustmentValueSource;
}

type Client = Prisma.TransactionClient | PrismaService;
type CostMap = Map<string, CountUnitCost>;

function firstPerItem<T>(
  rows: readonly T[],
  itemOf: (row: T) => string,
): Map<string, T> {
  const first = new Map<string, T>();
  for (const row of rows) {
    if (!first.has(itemOf(row))) {
      first.set(itemOf(row), row);
    }
  }
  return first;
}

/** What a posted count booked its differences at, by `itemId|locationId` (read from its adjustments). */
export async function findBookedUnitCosts(
  client: Client,
  scope: { tenantId: string; siteId: string },
  countNumber: string,
): Promise<CostMap> {
  const booked = await client.inventoryTransaction.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: scope.siteId,
      reference_id: countNumber,
      reason: StockAdjustmentReason.INVENTORY_COUNT,
      cost_basis: { not: null },
      value_source: { not: null },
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
              `${row.item_id}|${row.location_id}`,
              { unitCost: row.cost_basis, valueSource: row.value_source },
            ] as const,
          ]
        : [],
    ),
  );
}

/**
 * Values stocktake differences exactly like a manual correction (AUT-1048): average cost, else last EK
 * (latest receipt, catalog cost price, vendor article). Resolved set-based: at most six queries per call.
 */
@Injectable()
export class InventoryCountCostService {
  /** Items without a valuation basis are missing from the result. */
  async resolve(
    tx: Client,
    tenantId: string,
    siteId: string,
    itemIds: readonly string[],
  ): Promise<CostMap> {
    const costs: CostMap = new Map();
    const distinct = [...new Set(itemIds)];
    if (distinct.length === 0) {
      return costs;
    }
    const site = await tx.site.findFirst({
      where: { tenant_id: tenantId, id: siteId },
      select: { legal_entity_id: true },
    });
    if (!site?.legal_entity_id) {
      return costs;
    }
    await this.addAverages(tx, tenantId, site.legal_entity_id, distinct, costs);
    await this.addLastEk(tx, tenantId, site.legal_entity_id, distinct, costs);
    return costs;
  }

  private async addAverages(
    tx: Client,
    tenantId: string,
    legalEntityId: string,
    itemIds: readonly string[],
    costs: CostMap,
  ): Promise<void> {
    const valuations = await tx.inventoryValuation.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        catalog_item_id: { in: [...itemIds] },
        average_unit_cost: { not: null },
      },
      select: { catalog_item_id: true, average_unit_cost: true },
    });
    for (const row of valuations) {
      if (row.average_unit_cost != null) {
        costs.set(row.catalog_item_id, {
          unitCost: roundUnitCost(new Decimal(row.average_unit_cost)),
          valueSource: StockAdjustmentValueSource.AVG,
        });
      }
    }
  }

  private async addLastEk(
    tx: Client,
    tenantId: string,
    legalEntityId: string,
    itemIds: readonly string[],
    costs: CostMap,
  ): Promise<void> {
    const lastEk = new Map<string, Decimal>();
    const missing = () =>
      itemIds.filter((id) => !costs.has(id) && !lastEk.has(id));
    const take = (itemId: string, value: Prisma.Decimal.Value | null) => {
      if (value != null && !lastEk.has(itemId)) {
        lastEk.set(itemId, new Decimal(value));
      }
    };

    if (missing().length > 0) {
      const sites = await tx.site.findMany({
        where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
        select: { id: true },
      });
      if (sites.length > 0) {
        const receipts = await tx.inventoryTransaction.findMany({
          where: {
            tenant_id: tenantId,
            item_id: { in: missing() },
            site_id: { in: sites.map((site) => site.id) },
            type: TransactionType.PURCHASE_RECEIPT,
            cost_basis: { not: null },
            reversal_of_transaction_id: null,
            reversed_by: { none: {} },
          },
          orderBy: [{ item_id: 'asc' }, { createdAt: 'desc' }, { seq: 'desc' }],
          distinct: ['item_id'],
          select: { item_id: true, cost_basis: true },
        });
        receipts.forEach((row) => take(row.item_id, row.cost_basis));
      }
    }
    if (missing().length > 0) {
      const items = await tx.catalogItem.findMany({
        where: { tenant_id: tenantId, id: { in: missing() } },
        select: { id: true, cost_price: true },
      });
      items.forEach((row) => take(row.id, row.cost_price));
    }
    if (missing().length > 0) {
      const vendorRows = await tx.vendorArticle.findMany({
        where: {
          tenant_id: tenantId,
          catalog_item_id: { in: missing() },
          last_cost: { not: null },
        },
        orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
        select: { catalog_item_id: true, last_cost: true },
      });
      firstPerItem(vendorRows, (row) => row.catalog_item_id).forEach((row) =>
        take(row.catalog_item_id, row.last_cost),
      );
    }
    lastEk.forEach((value, itemId) =>
      costs.set(itemId, {
        unitCost: roundUnitCost(value),
        valueSource: StockAdjustmentValueSource.LAST_EK,
      }),
    );
  }
}
