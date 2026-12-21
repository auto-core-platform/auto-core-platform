import { randomUUID } from 'node:crypto';
import { InventoryCountStatus, LocationType } from '@prisma/client';
import { chunkArray } from '../../src/common/utils/promise.util.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

export const BENCHMARK_TOTAL_LINES = 10_000;
export const BENCHMARK_DIFFERENCE_LINES = 1_000;
const SEED_CHUNK_SIZE = 2_000;

export async function seedInventoryCountBenchmark(
  tenantPrisma: PrismaService,
  tenantId: string,
  siteId: string,
  userId: string,
): Promise<string> {
  const warehouse = await tenantPrisma.storageLocation.create({
    data: {
      tenant_id: tenantId,
      code: 'WH-BENCH',
      name: 'Benchmark warehouse',
      type: LocationType.warehouse,
      site_id: siteId,
    },
  });
  const bin = await tenantPrisma.storageLocation.create({
    data: {
      tenant_id: tenantId,
      code: 'BIN-BENCH-1',
      name: 'Benchmark bin',
      type: LocationType.bin,
      site_id: siteId,
      parent_id: warehouse.id,
    },
  });

  const itemIds = Array.from({ length: BENCHMARK_TOTAL_LINES }, () =>
    randomUUID(),
  );
  for (const chunk of chunkArray(
    itemIds.map((id, index) => ({
      id,
      tenant_id: tenantId,
      sku: `BENCH-${String(index).padStart(5, '0')}`,
      name: `Benchmark part ${index}`,
      cost_price: 4.5,
      retail_price: 9.99,
      unit: 'pcs',
    })),
    SEED_CHUNK_SIZE,
  )) {
    await tenantPrisma.catalogItem.createMany({ data: chunk });
  }

  for (const chunk of chunkArray(
    itemIds.map((catalogItemId) => ({
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId,
      location_id: bin.id,
      quantity_on_hand: 10,
    })),
    SEED_CHUNK_SIZE,
  )) {
    await tenantPrisma.inventoryStock.createMany({ data: chunk });
  }

  const now = new Date();
  const count = await tenantPrisma.inventoryCount.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      count_number: 'IV-BENCH-10K',
      scope: 'SITE',
      effective_date: now,
      status: InventoryCountStatus.COMPLETED,
      created_by_user_id: userId,
      opened_at: now,
      opened_by_user_id: userId,
      completed_at: now,
      completed_by_user_id: userId,
    },
  });

  const lineIds = Array.from({ length: BENCHMARK_TOTAL_LINES }, () =>
    randomUUID(),
  );
  for (const chunk of chunkArray(
    lineIds.map((id, index) => ({
      id,
      tenant_id: tenantId,
      count_id: count.id,
      site_id: siteId,
      catalog_item_id: itemIds[index],
      location_id: bin.id,
      expected_qty_snapshot: 10,
      counted_qty: index < BENCHMARK_DIFFERENCE_LINES ? 7 : 10,
    })),
    SEED_CHUNK_SIZE,
  )) {
    await tenantPrisma.inventoryCountLine.createMany({ data: chunk });
  }

  for (const chunk of chunkArray(
    lineIds.map((lineId, index) => ({
      tenant_id: tenantId,
      line_id: lineId,
      quantity: index < BENCHMARK_DIFFERENCE_LINES ? 7 : 10,
      counted_by_user_id: userId,
      ledger_seq_at_count: 0n,
    })),
    SEED_CHUNK_SIZE,
  )) {
    await tenantPrisma.inventoryCountEntry.createMany({ data: chunk });
  }

  return count.id;
}
