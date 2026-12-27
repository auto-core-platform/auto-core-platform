import type { StockTransferStatus } from '@prisma/client';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import type {
  StockTransferEventKind,
  StockTransferEventPayload,
} from './stock-transfer-events.js';

export type StockTransferHistoryKind =
  | 'REQUESTED'
  | 'APPROVED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'SHIPPED'
  | 'RECEIVED'
  | 'RETURN_ANNOUNCED'
  | 'RETURN_BLOCKED'
  | 'RETURNED'
  | 'LOST'
  | StockTransferEventKind;

export interface StockTransferHistoryLine {
  sku: string | null;
  name: string | null;
  quantity: string;
  binCode: string | null;
  /** AUT-3553: the quantity before an edit of the request. */
  previousQuantity?: string;
}

export interface StockTransferHistoryEvent {
  id: string;
  kind: StockTransferHistoryKind;
  /** null when the step happened before step times were recorded. */
  occurredAt: Date | null;
  actorName: string | null;
  reason: string | null;
  lines: StockTransferHistoryLine[];
  /** AUT-3553: header fields an edit changed. */
  changedFields?: StockTransferEventPayload['changedFields'];
  /** AUT-3553: the follow-up transfer of a partial shipment, or the one it follows. */
  relatedTransfer?: StockTransferEventPayload['relatedTransfer'];
}

export interface HistoryTransfer {
  createdAt: Date;
  status: StockTransferStatus;
  from_site_id: string;
  to_site_id: string;
  requested_by_user_id: string;
  approved_by_user_id: string | null;
  shipped_by_user_id: string | null;
  received_by_user_id?: string | null;
  reject_reason: string | null;
  cancel_reason: string | null;
}

export interface HistoryAuditRow {
  id: string;
  occurred_at: Date;
  actor_user_id: string | null;
  before: unknown;
  after: unknown;
}

export interface HistoryLedgerRow {
  id: string;
  createdAt: Date;
  type: string;
  site_id: string;
  quantity: { toString(): string };
  created_by_user_id: string | null;
  item: { sku: string; name: string } | null;
  location: { type: string; code?: string | null } | null;
  note?: string | null;
}

/** A stored return command; acceptance is read from the ledger, the announcement books nothing. */
export interface HistoryReturnRow {
  id: string;
  createdAt: Date;
  actor_user_id: string | null;
  history_lines: unknown;
}

export interface HistoryUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  employees?: readonly { tenant_id: string; name: string }[];
}

const IN_TRANSIT = 'in_transit';
const BLOCKED = 'blocked';

function statusOf(value: unknown): string | null {
  if (value && typeof value === 'object') {
    const status = (value as { status?: unknown }).status;
    return typeof status === 'string' ? status : null;
  }
  return null;
}

/** First audit row that moved the transfer into `status`. */
function auditTransition(
  rows: readonly HistoryAuditRow[],
  status: string,
): HistoryAuditRow | undefined {
  return rows.find(
    (row) => statusOf(row.after) === status && statusOf(row.before) !== status,
  );
}

interface SettlementGroup {
  kind: 'SHIPPED' | 'RECEIVED' | 'RETURNED' | 'RETURN_BLOCKED' | 'LOST';
  reason: string | null;
  at: Date;
  userId: string | null;
  lines: StockTransferHistoryLine[];
}

type SettlementKind = SettlementGroup['kind'];

function settlementKind(
  transfer: HistoryTransfer,
  row: HistoryLedgerRow,
): SettlementKind | null {
  // AUT-3542: a written-off loss leaves the in-transit location as an adjustment.
  if (row.type === 'ADJUSTMENT') return 'LOST';
  if (row.location?.type === IN_TRANSIT) return null;
  if (row.type === 'TRANSFER_OUT') {
    return row.site_id === transfer.from_site_id ? 'SHIPPED' : null;
  }
  if (row.type !== 'TRANSFER_IN') return null;
  if (row.site_id === transfer.to_site_id) return 'RECEIVED';
  if (row.site_id !== transfer.from_site_id) return null;
  return row.location?.type === BLOCKED ? 'RETURN_BLOCKED' : 'RETURNED';
}

function historyLine(
  row: HistoryLedgerRow,
  showBin: boolean,
): StockTransferHistoryLine {
  return {
    binCode: showBin ? (row.location?.code ?? null) : null,
    sku: row.item?.sku ?? null,
    name: row.item?.name ?? null,
    quantity: String(Math.abs(Number(row.quantity.toString()))),
  };
}

/** Ship/receive/return are ledger movements; one command shares one timestamp. */
function settlementGroups(
  transfer: HistoryTransfer,
  rows: readonly HistoryLedgerRow[],
  includeSourceBin: boolean,
): SettlementGroup[] {
  const groups = new Map<string, SettlementGroup>();
  for (const row of rows) {
    const kind = settlementKind(transfer, row);
    if (!kind) continue;
    const key = `${kind}:${row.createdAt.getTime()}:${row.created_by_user_id ?? ''}`;
    const group = groups.get(key) ?? {
      kind,
      at: row.createdAt,
      userId: row.created_by_user_id,
      reason: row.note ?? null,
      lines: [],
    };
    // AUT-3547: shipped and restocked rows sit on a source bin; a receipt or a blocked return does not.
    group.lines.push(
      historyLine(
        row,
        includeSourceBin && (kind === 'SHIPPED' || kind === 'RETURNED'),
      ),
    );
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** AUT-3553: edits and partial shipments are written as their own audit entries. */
function transferEvents(
  audit: readonly HistoryAuditRow[],
  nameById: (id: string | null) => string | null,
): StockTransferHistoryEvent[] {
  return audit
    .flatMap((row) => {
      const payload = (
        row.after as { transferEvent?: StockTransferEventPayload } | null
      )?.transferEvent;
      return payload ? [{ row, payload }] : [];
    })
    .map(({ row, payload }, index) => ({
      // No database ID in the response (AUT-1681).
      id: `${payload.kind.toLowerCase()}-${index}`,
      kind: payload.kind,
      occurredAt: row.occurred_at,
      actorName: nameById(row.actor_user_id),
      reason: null,
      lines: payload.lines.map((line) => ({ ...line, binCode: null })),
      changedFields: payload.changedFields,
      relatedTransfer: payload.relatedTransfer,
    }));
}

/** A step without audit row is still shown when the transfer state proves it happened. */
function hasUndatedStep(
  transfer: HistoryTransfer,
  kind: 'APPROVED' | 'REJECTED' | 'CANCELLED',
  fallbackUserId: string | null,
): boolean {
  return kind === 'APPROVED'
    ? Boolean(fallbackUserId)
    : transfer.status === kind;
}

export interface BuildHistoryInput {
  transfer: HistoryTransfer;
  audit: readonly HistoryAuditRow[];
  ledger: readonly HistoryLedgerRow[];
  returns: readonly HistoryReturnRow[];
  usersById: ReadonlyMap<string, HistoryUser>;
  tenantId: string;
  includeSourceBin: boolean;
}

/**
 * Timeline of a transfer: who did which step and when. Names only, never IDs.
 * Approve/reject/cancel times come from the audit log; ship/receive/return
 * from the ledger (every partial receipt and return is its own entry).
 * Steps from before times were recorded keep the stored user and no time.
 */
export function buildStockTransferHistory(
  input: BuildHistoryInput,
): StockTransferHistoryEvent[] {
  const {
    transfer,
    audit,
    ledger,
    returns,
    usersById,
    tenantId,
    includeSourceBin,
  } = input;
  const nameById = (id: string | null) => {
    const user = id ? usersById.get(id) : undefined;
    return resolveActorLabel(user, tenantId);
  };

  const events: StockTransferHistoryEvent[] = [
    {
      id: 'requested',
      kind: 'REQUESTED',
      occurredAt: transfer.createdAt,
      actorName: nameById(transfer.requested_by_user_id),
      reason: null,
      lines: [],
    },
  ];

  const fromAudit = (
    kind: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    fallbackUserId: string | null,
    reason: string | null,
  ) => {
    const row = auditTransition(audit, kind);
    if (!row && !hasUndatedStep(transfer, kind, fallbackUserId)) return;
    events.push({
      id: kind.toLowerCase(),
      kind,
      occurredAt: row?.occurred_at ?? null,
      actorName: nameById(row?.actor_user_id ?? fallbackUserId),
      reason,
      lines: [],
    });
  };
  fromAudit('APPROVED', transfer.approved_by_user_id, null);
  events.push(...transferEvents(audit, nameById));

  const groups = settlementGroups(transfer, ledger, includeSourceBin);
  const shippedGroups = groups.filter((group) => group.kind === 'SHIPPED');
  if (shippedGroups.length > 0 || transfer.shipped_by_user_id) {
    const first = shippedGroups[0];
    events.push({
      id: 'shipped',
      kind: 'SHIPPED',
      occurredAt: first?.at ?? null,
      actorName: nameById(first?.userId ?? transfer.shipped_by_user_id),
      reason: null,
      lines: shippedGroups.flatMap((group) => group.lines),
    });
  }

  groups
    .filter((group) => group.kind !== 'SHIPPED')
    .forEach((group, index) =>
      events.push({
        id: `${group.kind.toLowerCase()}-${index}`,
        kind: group.kind,
        occurredAt: group.at,
        actorName: nameById(
          group.userId ??
            (group.kind === 'RECEIVED'
              ? (transfer.received_by_user_id ?? null)
              : null),
        ),
        reason: group.reason,
        lines: group.lines,
      }),
    );

  // Returns from before AUT-3543 booked at once and already appear through the ledger.
  returns
    .filter((row) => row.actor_user_id)
    .forEach((row, index) =>
      events.push({
        // No database ID in the response (AUT-1681).
        id: `return-announced-${index}`,
        kind: 'RETURN_ANNOUNCED',
        occurredAt: row.createdAt,
        actorName: nameById(row.actor_user_id),
        reason: null,
        lines: (row.history_lines ?? []) as StockTransferHistoryLine[],
      }),
    );

  fromAudit('REJECTED', null, transfer.reject_reason);
  fromAudit('CANCELLED', null, transfer.cancel_reason);

  // Stable chronological order; undated legacy steps stay behind their predecessor.
  let carry = 0;
  const keyed = events.map((event, index) => {
    carry = event.occurredAt?.getTime() ?? carry;
    return { event, key: carry, index };
  });
  keyed.sort((a, b) => a.key - b.key || a.index - b.index);
  return keyed.map(({ event }) => event);
}
