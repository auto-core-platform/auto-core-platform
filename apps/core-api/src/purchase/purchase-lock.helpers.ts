import { Prisma } from '@prisma/client';

/**
 * Global lock order for purchase order operations (must match the BE-9 Release path):
 * 1. workshop_tasks (ORDER BY id ASC)
 * 2. workshop_task_line_items (ORDER BY id ASC)
 * 3. parts_reservations (linked slices, ORDER BY id ASC)  ← before PO rows
 * 4. purchase_orders (PO headers)
 * 5. purchase_order_items (PO lines, ORDER BY id ASC)
 *
 * Site and workshop order row come after the tasks: workshop_tasks, sites, workshop_orders.
 *
 * parts_reservations are locked before the PO header so that receive and the
 * upcoming BE-9 Release path (which locks reservations first) share the same
 * acquisition order and cannot deadlock each other.
 *
 * All row locks are strictly tenant-qualified and executed inside the calling
 * transaction.
 */

/** Allowlist of tables whose tenant rows may be locked through this module. */
export const LOCKABLE_TENANT_TABLES = [
  'workshop_tasks',
  'workshop_task_line_items',
  'parts_reservations',
  'purchase_orders',
  'purchase_order_items',
  'agent_proposals',
  'inventory_price_operations',
  'catalog_items',
  'customers',
  'sales_orders',
  'workshop_orders',
  'vehicles',
  'purchase_invoices',
  'supplier_e_invoice_receipts',
] as const;

export type LockableTenantTable = (typeof LOCKABLE_TENANT_TABLES)[number];

const LOCKABLE_TENANT_TABLE_SET: ReadonlySet<string> = new Set(
  LOCKABLE_TENANT_TABLES,
);

/** FOR NO KEY UPDATE does not wait for inserts that only reference the row (foreign key checks). */
export type TenantRowLockStrength = 'FOR UPDATE' | 'FOR NO KEY UPDATE';

const TENANT_ROW_LOCK_STRENGTH_SET: ReadonlySet<string> = new Set([
  'FOR UPDATE',
  'FOR NO KEY UPDATE',
]);

async function lockTenantRows(
  tx: Prisma.TransactionClient,
  tableName: LockableTenantTable,
  tenantId: string,
  ids: readonly string[],
  strength: TenantRowLockStrength = 'FOR UPDATE',
): Promise<void> {
  if (!LOCKABLE_TENANT_TABLE_SET.has(tableName)) {
    throw new RangeError(`Disallowed lock table: ${String(tableName)}`);
  }
  if (!TENANT_ROW_LOCK_STRENGTH_SET.has(strength)) {
    throw new RangeError(`Disallowed lock strength: ${String(strength)}`);
  }
  const sortedIds = [...new Set(ids)].sort();
  if (sortedIds.length === 0) {
    return;
  }

  // eslint-disable-next-line no-restricted-syntax -- ADR-locked sorted tenant-qualified row locks preserve the global lock order.
  await tx.$queryRaw`
    SELECT id
    FROM ${Prisma.raw(tableName)}
    WHERE tenant_id = ${tenantId}
      AND id IN (${Prisma.join(sortedIds)})
    ORDER BY id
    ${Prisma.raw(strength)}
  `;
}

export async function lockSingleTenantTableRow(
  tx: Prisma.TransactionClient,
  tableName: LockableTenantTable,
  tenantId: string,
  id: string,
  strength?: TenantRowLockStrength,
): Promise<void> {
  await lockTenantRows(tx, tableName, tenantId, [id], strength);
}

export async function lockWorkshopTasks(
  tx: Prisma.TransactionClient,
  tenantId: string,
  taskIds: readonly string[],
): Promise<void> {
  await lockTenantRows(tx, 'workshop_tasks', tenantId, taskIds);
}

export async function lockWorkshopTaskLineItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  lineIds: readonly string[],
): Promise<void> {
  await lockTenantRows(tx, 'workshop_task_line_items', tenantId, lineIds);
}

/**
 * Locks everything that releasing several reservations in one transaction touches, in the global order. Each release
 * locks its own task, line and reservation; one after the other that is no order, and a purchase order change that
 * holds one of the reservations and waits for another closes the cycle. A single release needs no lock before it.
 */
export async function lockReservationsForRelease(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservations: ReadonlyArray<{
    id: string;
    workshop_task_line_item_id: string;
    workshop_task_line_item: { workshop_task_id: string };
  }>,
): Promise<void> {
  if (reservations.length < 2) return;
  await lockWorkshopTasks(
    tx,
    tenantId,
    reservations.map((row) => row.workshop_task_line_item.workshop_task_id),
  );
  await lockWorkshopTaskLineItems(
    tx,
    tenantId,
    reservations.map((row) => row.workshop_task_line_item_id),
  );
  await lockPartsReservations(
    tx,
    tenantId,
    reservations.map((row) => row.id),
  );
}

export async function lockPurchaseOrderHeader(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<void> {
  await lockTenantRows(tx, 'purchase_orders', tenantId, [orderId]);
}

export async function lockPurchaseOrderItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemIds: readonly string[],
): Promise<void> {
  await lockTenantRows(tx, 'purchase_order_items', tenantId, itemIds);
}

/** Parts of a stock limit change: bulk and import queue on the same rows in the same order. */
export async function lockCatalogItems(
  tx: Prisma.TransactionClient,
  tenantId: string,
  itemIds: readonly string[],
): Promise<void> {
  await lockTenantRows(tx, 'catalog_items', tenantId, itemIds);
}

export async function lockPartsReservations(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reservationIds: readonly string[],
): Promise<void> {
  await lockTenantRows(tx, 'parts_reservations', tenantId, reservationIds);
}
