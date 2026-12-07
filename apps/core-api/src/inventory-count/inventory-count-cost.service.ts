import { Inject, Injectable } from '@nestjs/common';
import { Prisma, StockAdjustmentValueSource } from '@prisma/client';
import { InventoryItemMutationsService } from '../inventory/inventory-item-mutations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

import Decimal = Prisma.Decimal;

/** Unit value a stocktake difference is booked at, and where it comes from (AVG or LAST_EK). */
export interface CountUnitCost {
  unitCost: Decimal;
  valueSource: StockAdjustmentValueSource;
}

/** Values stocktake differences exactly like a manual correction (AUT-1048): average cost, else last EK. */
@Injectable()
export class InventoryCountCostService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(InventoryItemMutationsService)
    private readonly mutations: InventoryItemMutationsService,
  ) {}

  /** Items without a valuation basis are missing from the result. */
  async resolve(
    tx: Prisma.TransactionClient | PrismaService,
    tenantId: string,
    siteId: string,
    itemIds: readonly string[],
  ): Promise<Map<string, CountUnitCost>> {
    const costs = new Map<string, CountUnitCost>();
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
    const legalEntityId = site.legal_entity_id;
    const resolved = await Promise.all(
      distinct.map((itemId) =>
        this.mutations.resolveAutomaticAdjustmentCost(
          tx,
          tenantId,
          legalEntityId,
          itemId,
        ),
      ),
    );
    distinct.forEach((itemId, index) => {
      const { unitCost, valueSource } = resolved[index];
      if (unitCost !== null && valueSource !== null) {
        costs.set(itemId, { unitCost, valueSource });
      }
    });
    return costs;
  }
}
