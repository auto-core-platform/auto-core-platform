import type { Prisma } from '@prisma/client';
import type { RateHolder } from './labor-bulk-rate.helpers.js';

const CHUNK_SIZE = 5_000;

/** A large catalogue must not run into the 5 s default and roll back again and again. */
export const RATE_TRANSACTION_OPTIONS = { timeout: 120_000, maxWait: 10_000 };

export function chunked<T>(items: T[]): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += CHUNK_SIZE) {
    chunks.push(items.slice(start, start + CHUNK_SIZE));
  }
  return chunks;
}

function byRate(holders: RateHolder[]) {
  const groups = new Map<string, { rate: Prisma.Decimal; ids: string[] }>();
  for (const { id, rate } of holders) {
    const group = groups.get(rate.toString()) ?? { rate, ids: [] };
    group.ids.push(id);
    groups.set(rate.toString(), group);
  }
  return [...groups.values()];
}

/** One statement per target rate (and chunk), not one per row. */
export async function writeRates(
  tx: Prisma.TransactionClient,
  tenantId: string,
  operations: RateHolder[],
  categories: RateHolder[],
): Promise<void> {
  for (const { rate, ids } of byRate(operations)) {
    for (const chunk of chunked(ids)) {
      await tx.laborOperation.updateMany({
        where: { tenant_id: tenantId, id: { in: chunk } },
        data: { hourly_rate: rate },
      });
    }
  }
  for (const { rate, ids } of byRate(categories)) {
    for (const chunk of chunked(ids)) {
      await tx.laborCategory.updateMany({
        where: { tenant_id: tenantId, id: { in: chunk } },
        data: { default_hourly_rate: rate },
      });
    }
  }
}
