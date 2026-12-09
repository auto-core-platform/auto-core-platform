import type { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';

export type PurchaseAuditModel = 'PurchaseOrder' | 'PurchaseOrderItem';

/**
 * The Prisma audit extension logs updates and deletes only, so a created order or line has no history row.
 * This writes the CREATE row (actor, request metadata) inside the caller's transaction. Writes without an
 * authenticated user (jobs) are skipped: the history then falls back to the row's own creation time.
 */
export async function recordPurchaseCreateAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  model: PurchaseAuditModel,
  rows: ReadonlyArray<{ id: string }>,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const tenantId = user?.tenantId;
  if (!user || !tenantId || rows.length === 0) return;
  const data = rows.flatMap((source) => {
    const row = columnsOnly(source);
    const created = buildAuditLogCreateData({
      actor: {
        tenantId,
        user,
        requestMeta: TenantContextStorage.getRequestMeta(),
      },
      model,
      entityId: source.id,
      action: 'CREATE',
      before: null,
      after: row,
    });
    return created ? [created] : [];
  });
  await tx.auditLog.createMany({
    data: data as Prisma.AuditLogCreateManyInput[],
  });
}

/** Scalar columns only: a nested relation (the order's lines) is not part of the row's history. */
function columnsOnly(row: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(row as Record<string, unknown>).filter(
      ([, value]: [string, unknown]) =>
        value === null ||
        typeof value !== 'object' ||
        value instanceof Date ||
        isDecimal(value),
    ),
  );
}

function isDecimal(value: object): boolean {
  return typeof (value as { toFixed?: unknown }).toFixed === 'function';
}
