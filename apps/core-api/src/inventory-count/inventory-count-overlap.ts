import { ConflictException } from '@nestjs/common';
import { InventoryCountStatus, type Prisma } from '@prisma/client';
import type { CountAccess } from './inventory-count-transitions.js';

const { OPEN, COUNTING, COMPLETED } = InventoryCountStatus;

/**
 * AUT-2365: serializes every writer of count lines (open, addLines, scanner add-line) per tenant and site.
 * Under READ COMMITTED a parallel transaction's uncommitted lines are invisible to the overlap check; the
 * transaction-scoped advisory lock makes the second one wait until the first has committed.
 */
export async function lockSiteCounts(
  tx: Prisma.TransactionClient,
  access: CountAccess,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const material = `inventory_count_overlap:${access.tenantId}:${access.siteId}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${material}::text, 0))`;
}

/** Another live count (OPEN/COUNTING/COMPLETED) of this site must not cover the same item/bin pairs. */
export async function assertNoOverlappingCount(
  tx: Prisma.TransactionClient,
  access: CountAccess,
  id: string,
  seeds: readonly { catalogItemId: string; locationId: string }[],
): Promise<void> {
  if (seeds.length === 0) {
    return;
  }
  const pairs = new Set(
    seeds.map((seed) => `${seed.catalogItemId}|${seed.locationId}`),
  );
  const others = await tx.inventoryCountLine.findMany({
    where: {
      tenant_id: access.tenantId,
      site_id: access.siteId,
      count_id: { not: id },
      count: { status: { in: [OPEN, COUNTING, COMPLETED] } },
      catalog_item_id: { in: seeds.map((seed) => seed.catalogItemId) },
      location_id: { in: seeds.map((seed) => seed.locationId) },
    },
    select: {
      catalog_item_id: true,
      location_id: true,
      count: { select: { id: true, count_number: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
  const hit = others.find((line) =>
    pairs.has(`${line.catalog_item_id}|${line.location_id}`),
  );
  if (hit) {
    throw new ConflictException({
      code: 'INVENTORY_COUNT_OVERLAP',
      message: `${hit.count.count_number} already counts these bins.`,
      countNumber: hit.count.count_number,
      countId: hit.count.id,
    });
  }
}
