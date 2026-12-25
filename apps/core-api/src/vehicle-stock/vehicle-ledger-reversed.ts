import type { Prisma } from '@prisma/client';

/** The rows without a counter booking: one row can be cancelled only once. */
export async function withoutReversed<Entry extends { id: string }>(
  db: Pick<Prisma.TransactionClient, 'vehicleLedgerEntry'>,
  tenantId: string,
  entries: Entry[],
): Promise<Entry[]> {
  const counters = await db.vehicleLedgerEntry.findMany({
    where: {
      tenant_id: tenantId,
      reversal_of_id: { in: entries.map((entry) => entry.id) },
    },
    select: { reversal_of_id: true },
  });
  const reversed = new Set(counters.map((row) => row.reversal_of_id));
  return entries.filter((entry) => !reversed.has(entry.id));
}
