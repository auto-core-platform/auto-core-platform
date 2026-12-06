import { Prisma } from '@prisma/client';

export async function lockEntityRows(
  tx: Prisma.TransactionClient,
  tableName:
    | 'workshop_tasks'
    | 'workshop_task_line_items'
    | 'parts_reservations'
    | 'inventory_stocks',
  tenantId: string,
  ids: readonly string[],
): Promise<void> {
  const uniqueIds = Array.from(new Set(ids)).sort();
  if (uniqueIds.length === 0) {
    return;
  }

  const tableIdentifier = Prisma.raw(tableName);
  const idList = Prisma.join(uniqueIds);
  // eslint-disable-next-line no-restricted-syntax -- phase-3 lock hierarchy requires sorted tenant-qualified row locks.
  await tx.$queryRaw`
    SELECT id
    FROM ${tableIdentifier}
    WHERE tenant_id = ${tenantId}
      AND id IN (${idList})
    ORDER BY id
    FOR UPDATE
  `;
}
