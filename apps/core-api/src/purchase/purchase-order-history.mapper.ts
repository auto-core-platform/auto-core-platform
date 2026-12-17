import type {
  PurchaseOrderHistoryEventDto,
  PurchaseOrderHistoryEventType,
} from './dto/purchase-order-history-response.dto.js';

export type PurchaseOrderAuditRow = {
  id: string;
  entity_type: string;
  entity_id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  actor_user_id: string | null;
  actor_type: 'USER' | 'SYSTEM' | 'MIGRATION';
  occurred_at: Date;
  before: unknown;
  after: unknown;
  diff: unknown;
};

type Draft = Pick<
  PurchaseOrderHistoryEventDto,
  'type' | 'from' | 'to' | 'itemId'
> & { reason?: string | null };

const LINE_CHANGE_TYPES: ReadonlySet<string> = new Set([
  'ITEM_ADDED',
  'ITEM_REMOVED',
  'QUANTITY_CHANGED',
  'PRICE_CHANGED',
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** "12.000" and 12 are the same quantity; null when the value is absent or not numeric. */
function toNumberString(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? String(parsed) : null;
}

function fieldChange(
  diff: Record<string, unknown>,
  field: string,
): { before: string | null; after: string | null } | null {
  const entry = asRecord(diff[field]);
  if (!('after' in entry)) return null;
  const before = toNumberString(entry.before);
  const after = toNumberString(entry.after);
  return before === after ? null : { before, after };
}

function orderDrafts(row: PurchaseOrderAuditRow): Draft[] {
  if (row.action === 'CREATE') {
    return [{ type: 'ORDER_CREATED', from: null, to: null, itemId: null }];
  }
  if (row.action !== 'UPDATE') return [];
  const diff = asRecord(row.diff);
  const status = asRecord(diff.status);
  if (status.after === 'CANCELLED') {
    const reason = asRecord(diff.cancel_reason).after;
    return [
      {
        type: 'ORDER_CANCELLED',
        from: null,
        to: null,
        itemId: null,
        reason: typeof reason === 'string' ? reason : null,
      },
    ];
  }
  return status.before === 'DRAFT' && status.after === 'SENT'
    ? [{ type: 'ORDER_SENT', from: null, to: null, itemId: null }]
    : [];
}

function receiptDraft(row: PurchaseOrderAuditRow): Draft[] {
  const received = fieldChange(asRecord(row.diff), 'quantity_received');
  if (!received) return [];
  const delta = Number(received.after ?? 0) - Number(received.before ?? 0);
  return [
    {
      type: delta > 0 ? 'GOODS_RECEIVED' : 'GOODS_RECEIPT_REVERSED',
      from: null,
      to: String(delta),
      itemId: row.entity_id,
    },
  ];
}

function itemUpdateDrafts(row: PurchaseOrderAuditRow): Draft[] {
  const diff = asRecord(row.diff);
  const drafts: Draft[] = [];
  const changes: [string, PurchaseOrderHistoryEventType][] = [
    ['quantity', 'QUANTITY_CHANGED'],
    ['unit_cost', 'PRICE_CHANGED'],
  ];
  for (const [field, type] of changes) {
    const change = fieldChange(diff, field);
    if (change) {
      drafts.push({
        type,
        from: change.before,
        to: change.after,
        itemId: row.entity_id,
      });
    }
  }
  return [...drafts, ...receiptDraft(row)];
}

function itemDrafts(row: PurchaseOrderAuditRow): Draft[] {
  if (row.action === 'UPDATE') return itemUpdateDrafts(row);
  const snapshot = asRecord(row.action === 'CREATE' ? row.after : row.before);
  return [
    {
      type: row.action === 'CREATE' ? 'ITEM_ADDED' : 'ITEM_REMOVED',
      from: toNumberString(snapshot.unit_cost),
      to: toNumberString(snapshot.quantity),
      itemId: row.entity_id,
    },
  ];
}

/** Catalog item id of the line, read from the audit snapshots (a deleted line is no longer in the order). */
export function auditRowCatalogItemId(
  row: PurchaseOrderAuditRow,
): string | null {
  for (const snapshot of [row.after, row.before]) {
    const id = asRecord(snapshot).catalog_item_id;
    if (typeof id === 'string') return id;
  }
  return null;
}

/**
 * Turns audit rows of an order and its lines into chronological history events. One audit row can yield several
 * events (quantity and price changed in one save). Only DRAFT to SENT counts as "sent": partial, complete and the
 * return to sent after a full reversal follow from the goods receipts shown.
 */
/** True when a line change happened after the order was sent (the vendor already had the order). */
function isChangedAfterSend(
  type: string,
  occurredAt: Date,
  sentAt: Date | null,
): boolean {
  return (
    sentAt !== null &&
    LINE_CHANGE_TYPES.has(type) &&
    occurredAt.getTime() > sentAt.getTime()
  );
}

function toActor(
  row: PurchaseOrderAuditRow,
  actorEmails: ReadonlyMap<string, string>,
): PurchaseOrderHistoryEventDto['actor'] {
  const isSystem = row.actor_type !== 'USER';
  if (!row.actor_user_id && !isSystem) return null;
  return {
    userId: row.actor_user_id,
    email: (row.actor_user_id && actorEmails.get(row.actor_user_id)) || null,
    isSystem,
  };
}

export function mapPurchaseOrderHistory(
  rows: readonly PurchaseOrderAuditRow[],
  lineLabels: ReadonlyMap<string, string>,
  actorEmails: ReadonlyMap<string, string> = new Map(),
  sentAt: Date | null = null,
): PurchaseOrderHistoryEventDto[] {
  return rows.flatMap((row) => {
    const drafts =
      row.entity_type === 'PurchaseOrder' ? orderDrafts(row) : itemDrafts(row);
    return drafts.map(({ reason, ...draft }, index) => ({
      id: `${row.id}:${index}`,
      ...draft,
      reason: reason ?? null,
      afterSent: isChangedAfterSend(draft.type, row.occurred_at, sentAt),
      occurredAt: row.occurred_at.toISOString(),
      actor: toActor(row, actorEmails),
      itemLabel: draft.itemId ? (lineLabels.get(draft.itemId) ?? null) : null,
    }));
  });
}
