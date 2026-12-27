import type { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';

export type PurchaseAuditModel =
  'PurchaseOrder' | 'PurchaseOrderItem' | 'PurchaseInvoice';

/**
 * The Prisma audit extension logs updates and deletes only, so a created order or line has no history row.
 * This writes the CREATE row (actor, request metadata) inside the caller's transaction. Writes without an
 * authenticated user (jobs) are skipped: the history then has no "created" entry for that order or bill.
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

/**
 * A change to a goods receipt (correction, reversal reason) belongs to the order's history. Receipts are not
 * audited by the extension, so the row is written on the order inside the caller's transaction.
 */
export async function recordPurchaseOrderAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  orderId: string,
  change: { before: object; after: object },
): Promise<void> {
  await recordUpdateAudit(tx, 'PurchaseOrder', orderId, change);
}

/** The same for a value of an order line that is no column of it, e.g. the price of one delivery. */
export async function recordPurchaseItemAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  itemId: string,
  change: { before: object; after: object },
): Promise<void> {
  await recordUpdateAudit(tx, 'PurchaseOrderItem', itemId, change);
}

async function recordUpdateAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  model: PurchaseAuditModel,
  entityId: string,
  change: { before: object; after: object },
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const tenantId = user?.tenantId;
  if (!user || !tenantId) return;
  const data = buildAuditLogCreateData({
    actor: {
      tenantId,
      user,
      requestMeta: TenantContextStorage.getRequestMeta(),
    },
    model,
    entityId,
    action: 'UPDATE',
    ...change,
  });
  if (!data) return;
  await tx.auditLog.createMany({
    data: [data as Prisma.AuditLogCreateManyInput],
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
