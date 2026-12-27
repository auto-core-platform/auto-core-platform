import { PurchaseOrderStatus, type Prisma } from '@prisma/client';
import { recordPurchaseOrderAudit } from './purchase-order-audit.helpers.js';

/**
 * AUT-3294: a sent order that changes afterwards leaves the supplier with an old version until someone tells them
 * (e-mail or phone). `supplier_change_since` is what they last got, so the changed lines can be marked.
 */
export interface SupplierChangeState {
  sent_at?: Date | null;
  without_order?: boolean;
  supplier_change_pending?: boolean;
  supplier_informed_at?: Date | null;
}

/** Columns to write when a sent order changes; empty while the supplier never got the order. */
export function supplierOutdatedData(order: SupplierChangeState): {
  supplier_change_pending?: true;
  supplier_change_since?: Date;
} {
  // An order booked at the counter (without_order) was never sent to anyone.
  if (!order.sent_at || order.without_order) return {};
  return {
    supplier_change_pending: true,
    // Unreported changes keep their baseline, so the next message names all of them.
    ...(order.supplier_change_pending
      ? {}
      : {
          supplier_change_since: order.supplier_informed_at ?? order.sent_at,
        }),
  };
}

export async function markSupplierOutdated(
  tx: Pick<Prisma.TransactionClient, 'purchaseOrder'>,
  tenantId: string,
  order: SupplierChangeState & { id: string },
): Promise<void> {
  const data = supplierOutdatedData(order);
  if (!data.supplier_change_pending) return;
  await tx.purchaseOrder.updateMany({
    where: { id: order.id, tenant_id: tenantId },
    data,
  });
}

/** Audit event on the order: what happened to these lines so far is nothing the supplier still has to hear. */
export const SUPPLIER_SETTLED_EVENT = 'PURCHASE_ORDER_LINES_SETTLED';

export async function settleSupplierLines(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  orderId: string,
  itemIds: string[],
): Promise<void> {
  await recordPurchaseOrderAudit(tx, orderId, {
    before: {},
    after: { event: SUPPLIER_SETTLED_EVENT, itemIds },
  });
}

/** A pending change or cancellation can always be reported; an open sent order can also just be sent again. */
export function canInformSupplier(order: {
  status: PurchaseOrderStatus;
  without_order?: boolean;
  supplier_change_pending?: boolean;
}): boolean {
  if (order.without_order || order.status === PurchaseOrderStatus.DRAFT) {
    return false;
  }
  return (
    Boolean(order.supplier_change_pending) ||
    order.status === PurchaseOrderStatus.SENT ||
    order.status === PurchaseOrderStatus.PARTIAL
  );
}

export type SupplierLineMark =
  | { kind: 'new' }
  // `unitCostFrom: null` = the supplier's version had no price.
  | { kind: 'changed'; quantityFrom?: string; unitCostFrom?: string | null };

export interface SupplierRemovedLine {
  catalog_item_id: string;
}

export interface SupplierChanges {
  marks: Map<string, SupplierLineMark>;
  removed: SupplierRemovedLine[];
}

export interface SupplierChangeAuditRow {
  entity_id: string;
  action: string;
  before: unknown;
  after?: unknown;
  diff: unknown;
  occurred_at: Date;
}

interface CurrentLine {
  id: string;
  quantity: unknown;
  quantity_replaced?: unknown;
  unit_cost: unknown;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/**
 * The value the supplier knows: the `before` of the first change, when it differs from today's; `null` when they
 * had none, `undefined` when nothing is to report.
 */
function previousValue(
  rows: readonly SupplierChangeAuditRow[],
  field: 'quantity' | 'unit_cost',
  current: unknown,
): string | null | undefined {
  for (const row of rows) {
    const diff = asRecord(row.diff);
    // An accepted over-delivery raises the quantity and a replacement (or its undo) moves it to another line:
    // neither changes what was ordered from the supplier.
    if (
      !(field in diff) ||
      'quantity_over_accepted' in diff ||
      'quantity_replaced' in diff
    ) {
      continue;
    }
    const before = asRecord(diff[field]).before;
    if (typeof before !== 'string' && typeof before !== 'number') {
      return current === null ? undefined : null;
    }
    return Number(before) === Number(current) ? undefined : String(before);
  }
  return undefined;
}

function markLine(
  line: CurrentLine,
  rows: readonly SupplierChangeAuditRow[],
): SupplierLineMark | null {
  if (rows.some((row) => row.action === 'CREATE')) return { kind: 'new' };
  const ordered = Number(line.quantity) + Number(line.quantity_replaced ?? 0);
  const quantityFrom = previousValue(rows, 'quantity', ordered) ?? undefined;
  const unitCostFrom = previousValue(rows, 'unit_cost', line.unit_cost);
  if (quantityFrom === undefined && unitCostFrom === undefined) return null;
  return { kind: 'changed', quantityFrom, unitCostFrom };
}

/** Line rows by line, without what `settleSupplierLines` has settled since. */
function unreportedByLine(
  rows: readonly SupplierChangeAuditRow[],
): Map<string, SupplierChangeAuditRow[]> {
  const settledAt = new Map<string, number>();
  for (const row of rows) {
    const after = asRecord(row.after);
    if (after.event !== SUPPLIER_SETTLED_EVENT) continue;
    for (const itemId of after.itemIds as string[]) {
      settledAt.set(itemId, row.occurred_at.getTime());
    }
  }
  const byLine = new Map<string, SupplierChangeAuditRow[]>();
  for (const row of rows) {
    if (asRecord(row.after).event === SUPPLIER_SETTLED_EVENT) continue;
    const settled = settledAt.get(row.entity_id);
    if (settled !== undefined && row.occurred_at.getTime() <= settled) continue;
    byLine.set(row.entity_id, [...(byLine.get(row.entity_id) ?? []), row]);
  }
  return byLine;
}

/** Audit rows of the order's lines since the supplier's version, oldest first, turned into line marks. */
export function deriveSupplierChanges(
  rows: readonly SupplierChangeAuditRow[],
  lines: readonly CurrentLine[],
): SupplierChanges {
  const byLine = unreportedByLine(rows);
  const marks = new Map<string, SupplierLineMark>();
  for (const line of lines) {
    const mark = markLine(line, byLine.get(line.id) ?? []);
    if (mark) marks.set(line.id, mark);
  }
  const removed: SupplierRemovedLine[] = [];
  for (const lineRows of byLine.values()) {
    const deleted = lineRows.find((row) => row.action === 'DELETE');
    // Added and removed again: the supplier never saw it.
    if (!deleted || lineRows.some((row) => row.action === 'CREATE')) continue;
    const catalogItemId = asRecord(deleted.before).catalog_item_id;
    if (typeof catalogItemId === 'string') {
      removed.push({ catalog_item_id: catalogItemId });
    }
  }
  return { marks, removed };
}

export async function loadSupplierChanges(
  prisma: Pick<Prisma.TransactionClient, 'auditLog'>,
  tenantId: string,
  orderId: string,
  since: Date,
  lines: readonly CurrentLine[],
): Promise<SupplierChanges> {
  const ofThisOrder = { path: ['purchase_order_id'], equals: orderId };
  const rows = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      occurred_at: { gt: since },
      OR: [
        {
          entity_type: 'PurchaseOrderItem',
          OR: [
            { entity_id: { in: lines.map((line) => line.id) } },
            { action: 'CREATE', after: ofThisOrder },
            { action: 'DELETE', before: ofThisOrder },
          ],
        },
        {
          entity_type: 'PurchaseOrder',
          entity_id: orderId,
          after: { path: ['event'], equals: SUPPLIER_SETTLED_EVENT },
        },
      ],
    },
    select: {
      entity_id: true,
      action: true,
      before: true,
      after: true,
      diff: true,
      occurred_at: true,
    },
    orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
  });
  return deriveSupplierChanges(rows, lines);
}
