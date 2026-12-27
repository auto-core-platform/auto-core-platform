import type {
  Prisma,
  StockTransferReturnReason,
  StockTransferStatus,
} from '@prisma/client';
import { createHash } from 'node:crypto';

export interface TransferSourceBin {
  locationId: string;
  code: string;
  name: string;
  quantity: string;
  returnedQty: string;
}

export interface SerializedTransferLine {
  id: string;
  catalogItemId: string;
  sku: string | null;
  name: string | null;
  unit: string | null;
  requestedQty: string;
  approvedQty: string;
  shippedQty: string;
  receivedQty: string;
  returnedQty: string;
  returningQty: string;
  blockedQty: string;
  wrongItemNote: string | null;
  /** Reported as not arrived, not resolved yet (AUT-3542). */
  missingQty: string;
  /** Written off as lost (AUT-3542). */
  lostQty: string;
  sourceLocationId: string | null;
  destLocationId: string | null;
  fromBinCode: string | null;
  fromBinName: string | null;
  toBinCode: string | null;
  toBinName: string | null;
  /** AUT-3547: the bins of a line shipped from several; null otherwise. */
  sourceBins: TransferSourceBin[] | null;
  /** Available at the source site (on hand minus reserved); null when not applicable. */
  availableQty: string | null;
  availableByBin: Array<{
    locationId: string;
    code: string;
    name: string;
    qty: string;
  }> | null;
}

/** AUT-3546: what a receive reserved for the transfer's workshop order. */
export interface TransferJobReservation {
  workshopOrderId: string;
  workshopOrderNumber: string;
  reservedQty: string;
  /** Set when the order takes no parts any more; nothing was reserved then. */
  skipped: 'CANCELLED' | 'INVOICED' | null;
}

export interface SerializedStockTransfer {
  id: string;
  transferNumber: string;
  fromSiteId: string;
  fromSiteName: string | null;
  toSiteId: string;
  toSiteName: string | null;
  status: StockTransferStatus;
  version: number;
  requestedByUserId: string;
  /** True when the caller (DB user id) filed the request; the UI cannot compare DB ids with the Firebase UID. */
  requestedByMe: boolean;
  approvedByUserId: string | null;
  shippedByUserId: string | null;
  receivedByUserId: string | null;
  rejectReason: string | null;
  cancelReason: string | null;
  returnReason: StockTransferReturnReason | null;
  note: string | null;
  /** Needed-by date as YYYY-MM-DD. */
  neededBy: string | null;
  workshopOrderId: string | null;
  workshopOrderNumber: string | null;
  /** Only in the answer of a receive. */
  jobReservation: TransferJobReservation | null;
  createdAt: Date;
  updatedAt: Date;
  lines: SerializedTransferLine[];
}

type TransferLineRow = StockTransferWithSitesAndLines['lines'][number];
type BinLocation = NonNullable<TransferLineRow['source_location']>;
type BinFields = {
  id: string | null;
  code: string | null;
  name: string | null;
};

const HIDDEN_BIN: BinFields = { id: null, code: null, name: null };

function binFields(
  locationId: string | null,
  location: BinLocation | null | undefined,
): BinFields {
  return {
    id: locationId ?? null,
    code: location?.code ?? null,
    name: location?.name ?? null,
  };
}

/** One bin side per call: `from` (source) and `to` (destination). */
function serializeBins(
  line: TransferLineRow,
  includeSourceBin: boolean,
): Pick<
  SerializedTransferLine,
  | 'sourceLocationId'
  | 'destLocationId'
  | 'fromBinCode'
  | 'fromBinName'
  | 'toBinCode'
  | 'toBinName'
> {
  const from = includeSourceBin
    ? binFields(line.source_location_id, line.source_location)
    : HIDDEN_BIN;
  const to = binFields(line.dest_location_id, line.dest_location);
  return {
    sourceLocationId: from.id,
    fromBinCode: from.code,
    fromBinName: from.name,
    destLocationId: to.id,
    toBinCode: to.code,
    toBinName: to.name,
  };
}

/**
 * Ruling 43: one caller-aware serializer. Source-bin identity is null unless
 * the caller has from-site access; from/to site identity stays visible.
 */
export function serializeStockTransfer(
  transfer: StockTransferWithSitesAndLines,
  options: { includeSourceBin: boolean; viewerUserId?: string | null },
): SerializedStockTransfer {
  const includeSourceBin = options.includeSourceBin;
  return {
    id: transfer.id,
    transferNumber: transfer.transfer_number,
    fromSiteId: transfer.from_site_id,
    fromSiteName: transfer.from_site?.name ?? null,
    toSiteId: transfer.to_site_id,
    toSiteName: transfer.to_site?.name ?? null,
    status: transfer.status,
    version: transfer.version,
    requestedByUserId: transfer.requested_by_user_id,
    requestedByMe:
      !!options.viewerUserId &&
      transfer.requested_by_user_id === options.viewerUserId,
    approvedByUserId: transfer.approved_by_user_id,
    shippedByUserId: transfer.shipped_by_user_id,
    receivedByUserId: transfer.received_by_user_id,
    rejectReason: transfer.reject_reason,
    cancelReason: transfer.cancel_reason,
    returnReason: transfer.return_reason,
    note: transfer.note,
    neededBy: transfer.needed_by?.toISOString().slice(0, 10) ?? null,
    workshopOrderId: transfer.workshop_order_id,
    workshopOrderNumber: transfer.workshop_order?.order_number ?? null,
    jobReservation: transfer.job_reservation ?? null,
    createdAt: transfer.createdAt,
    updatedAt: transfer.updatedAt,
    lines: transfer.lines.map((line) => ({
      id: line.id,
      catalogItemId: line.catalog_item_id,
      sku: line.catalog_item?.sku ?? null,
      name: line.catalog_item?.name ?? null,
      unit: line.catalog_item?.unit ?? null,
      requestedQty: line.requested_qty.toString(),
      approvedQty: line.approved_qty.toString(),
      shippedQty: line.shipped_qty.toString(),
      receivedQty: line.received_qty.toString(),
      returnedQty: line.returned_qty.toString(),
      missingQty: line.missing_qty.toString(),
      lostQty: line.lost_qty.toString(),
      returningQty: line.returning_qty.toString(),
      blockedQty: line.blocked_qty.toString(),
      wrongItemNote: line.wrong_item_note,
      sourceBins: includeSourceBin ? (line.source_split ?? null) : null,
      availableQty: null,
      availableByBin: null,
      ...serializeBins(line, includeSourceBin),
    })),
  };
}

type TransferRow = {
  id: string;
  transfer_number: string;
  from_site_id: string;
  to_site_id: string;
  status: StockTransferStatus;
  version: number;
  requested_by_user_id: string;
  approved_by_user_id: string | null;
  shipped_by_user_id: string | null;
  received_by_user_id: string | null;
  reject_reason: string | null;
  cancel_reason: string | null;
  return_reason: StockTransferReturnReason | null;
  note: string | null;
  needed_by: Date | null;
  workshop_order_id: string | null;
  workshop_order?: { order_number: string } | null;
  job_reservation?: TransferJobReservation | null;
  createdAt: Date;
  updatedAt: Date;
  from_site: { name: string } | null;
  to_site: { name: string } | null;
  lines: Array<{
    id: string;
    catalog_item_id: string;
    catalog_item?: { sku: string; name: string; unit?: string | null } | null;
    source_location_id: string | null;
    source_location?: { code: string; name: string } | null;
    dest_location_id: string | null;
    dest_location?: { code: string; name: string } | null;
    source_bins?: Prisma.JsonValue;
    source_split?: TransferSourceBin[];
    requested_qty: Prisma.Decimal;
    approved_qty: Prisma.Decimal;
    shipped_qty: Prisma.Decimal;
    received_qty: Prisma.Decimal;
    returned_qty: Prisma.Decimal;
    returning_qty: Prisma.Decimal;
    blocked_qty: Prisma.Decimal;
    wrong_item_note: string | null;
    missing_qty: Prisma.Decimal;
    lost_qty: Prisma.Decimal;
  }>;
};

export type StockTransferWithSitesAndLines = TransferRow;

/**
 * Ruling 43: what a serialized line says about the source site. Every path that redacts an already
 * serialized line (command replay, realtime) nulls this one list.
 */
export const REDACTED_SOURCE_LINE_FIELDS = {
  sourceLocationId: null,
  fromBinCode: null,
  fromBinName: null,
  sourceBins: null,
  availableQty: null,
  availableByBin: null,
} as const;

/**
 * Ruling 30/43: idempotent replays re-serialize the stored first response
 * through the same caller-aware redaction instead of returning
 * `response_body` raw.
 */
export function redactStoredCommandResponse<T extends SerializedStockTransfer>(
  stored: T,
  includeSourceBin: boolean,
  viewerUserId?: string | null,
): T {
  const withViewer = {
    ...stored,
    requestedByMe: !!viewerUserId && stored.requestedByUserId === viewerUserId,
  };
  if (includeSourceBin) {
    return withViewer;
  }
  return {
    ...withViewer,
    lines: stored.lines.map((line) => ({
      ...line,
      ...REDACTED_SOURCE_LINE_FIELDS,
    })),
  };
}

/**
 * Ruling 30: canonical request hash for durable receive/return idempotency.
 * Line order is normalized so a retried identical body hashes equal.
 */
export function hashCommandRequest(body: unknown): string {
  return createHash('sha256').update(canonicalize(body)).digest('hex');
}

function canonicalize(value: unknown): string {
  if (Array.isArray(value)) {
    const elements = value.map(canonicalize).sort();
    return `[${elements.join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
