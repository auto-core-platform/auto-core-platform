import { Prisma, StockAdjustmentValueSource } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { roundUnitCost } from './inventory-valuation.math.js';
import type { InventoryValuationService } from './inventory-valuation.service.js';

/** Unit cost of a booking without a document: current average (AVG), else last purchase price (LAST_EK), else null. */
export async function resolveAutomaticUnitCost(
  tx: Prisma.TransactionClient | PrismaService,
  valuationService: Pick<InventoryValuationService, 'resolveLastEk'>,
  tenantId: string,
  legalEntityId: string,
  itemId: string,
): Promise<{
  unitCost: Prisma.Decimal | null;
  valueSource: StockAdjustmentValueSource | null;
}> {
  const valuation = await tx.inventoryValuation.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: legalEntityId,
      catalog_item_id: itemId,
    },
    select: { average_unit_cost: true },
  });

  if (valuation?.average_unit_cost != null) {
    return {
      unitCost: roundUnitCost(new Prisma.Decimal(valuation.average_unit_cost)),
      valueSource: StockAdjustmentValueSource.AVG,
    };
  }

  const lastEk = await valuationService.resolveLastEk(
    tx,
    tenantId,
    legalEntityId,
    itemId,
  );
  if (lastEk !== null) {
    return {
      unitCost: roundUnitCost(lastEk),
      valueSource: StockAdjustmentValueSource.LAST_EK,
    };
  }

  return { unitCost: null, valueSource: null };
}
