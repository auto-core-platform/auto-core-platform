import { randomUUID } from 'node:crypto';
import { InventoryCountStatus, LocationType } from '@prisma/client';
import { chunkArray } from '../../src/common/utils/promise.util.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';

export const BENCHMARK_TOTAL_LINES = 10_000;
export const BENCHMARK_DIFFERENCE_LINES = 1_000;
const SEED_CHUNK_SIZE = 2_000;
/** Lines spread over many bins, like a site count. */
const BENCHMARK_BINS = 100;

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
  const binIds: string[] = [];
  for (let index = 0; index < BENCHMARK_BINS; index += 1) {
    const bin = await tenantPrisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: `BIN-BENCH-${index + 1}`,
        name: `Benchmark bin ${index + 1}`,
        type: LocationType.bin,
        site_id: siteId,
        parent_id: warehouse.id,
      },
    });
    binIds.push(bin.id);
  }

  const itemIds = Array.from({ length: BENCHMARK_TOTAL_LINES }, () =>
    randomUUID(),
  );
  for (const chunk of chunkArray(
    itemIds.map((id, index) => ({
      id,
      tenant_id: tenantId,
      sku: `BENCH-${String(index).padStart(5, '0')}`,
      name: `Benchmark part ${index}`,
      // A value per item, as average costs are in a real warehouse (AUT-3164).
      cost_price: (450 + index) / 100,
      retail_price: 9.99,
      unit: 'pcs',
    })),
    SEED_CHUNK_SIZE,
  )) {
    await tenantPrisma.catalogItem.createMany({ data: chunk });
  }

  for (const chunk of chunkArray(
    itemIds.map((catalogItemId, index) => ({
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: catalogItemId,
      location_id: binIds[index % BENCHMARK_BINS],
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
      location_id: binIds[index % BENCHMARK_BINS],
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
