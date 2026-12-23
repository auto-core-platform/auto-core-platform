import { Prisma } from '@prisma/client';
import {
  assertLineQuantityWhole,
  lineSku,
  transferError,
} from './stock-transfer-errors.js';

import Decimal = Prisma.Decimal;

/** AUT-3547: one bin of a line that shipped from several bins (stored in `source_bins`). */
export interface SourceBinShare {
  locationId: string;
  quantity: string;
  returnedQty: string;
}

export interface SourceAllocation {
  locationId: string;
  quantity: Decimal;
}

/** The stored split of a line; empty for a line that ships from one bin. */
export function parseSourceBins(value: unknown): SourceBinShare[] {
  return Array.isArray(value) ? (value as SourceBinShare[]) : [];
}

type ShipSourceLine = {
  id: string;
  approved_qty: Decimal;
  source_location_id: string | null;
  catalog_item?: { sku: string | null; unit?: string | null } | null;
};

export type ShipRequestLine = {
  id: string;
  sourceLocationId?: string;
  sources?: Array<{ locationId: string; quantity: number }>;
};

/**
 * Resolves the source bins of every line with approved qty. A request body names
 * either one bin or a split over several bins; a preset bin of the line stays
 * frozen: it must be the one bin, or one of the split.
 */
export function resolveShipSources(
  lines: ShipSourceLine[],
  requested: ShipRequestLine[],
): Map<string, SourceAllocation[]> {
  const requestedById = new Map(requested.map((line) => [line.id, line]));
  assertShipLinesMatch(lines, requestedById);
  const allocationsByLine = new Map<string, SourceAllocation[]>();
  for (const line of lines) {
    const allocations = resolveLineAllocations(
      line,
      requestedById.get(line.id),
    );
    if (allocations.length > 0) {
      allocationsByLine.set(line.id, allocations);
    }
  }
  return allocationsByLine;
}

/** Every requested line belongs to the transfer and every approved line is requested. */
function assertShipLinesMatch(
  lines: ShipSourceLine[],
  requestedById: Map<string, unknown>,
): void {
  const positiveLines = lines.filter((line) => line.approved_qty.gt(0));
  if (positiveLines.length === 0) {
    throw transferError(
      'STOCK_TRANSFER_SHIP_NO_APPROVED_LINES',
      'Transfer has no line with approved qty to ship.',
    );
  }
  const knownIds = new Set(lines.map((line) => line.id));
  for (const lineId of requestedById.keys()) {
    if (!knownIds.has(lineId)) {
      throw transferError(
        'STOCK_TRANSFER_LINE_NOT_IN_TRANSFER',
        `Line ${lineId} does not belong to this transfer.`,
        { lineId },
      );
    }
  }
  for (const line of positiveLines) {
    if (!requestedById.has(line.id)) {
      throw transferError(
        'STOCK_TRANSFER_SHIP_LINE_MISSING',
        'Line has approved qty and must be included in the ship request.',
        { lineId: line.id, sku: lineSku(line) },
      );
    }
  }
}

function requestedAllocations(
  line: ShipSourceLine,
  request: ShipRequestLine | undefined,
): SourceAllocation[] | null {
  if (request?.sources) {
    return request.sources.map((source) => ({
      locationId: source.locationId,
      quantity: new Decimal(source.quantity),
    }));
  }
  const locationId = request?.sourceLocationId ?? line.source_location_id;
  return locationId ? [{ locationId, quantity: line.approved_qty }] : null;
}

function resolveLineAllocations(
  line: ShipSourceLine,
  request: ShipRequestLine | undefined,
): SourceAllocation[] {
  const params = { lineId: line.id, sku: lineSku(line) };
  if (line.approved_qty.eq(0)) {
    if (request?.sourceLocationId || request?.sources) {
      throw transferError(
        'STOCK_TRANSFER_SHIP_NO_SOURCE_ALLOWED',
        'Line has no approved qty; a source bin cannot be set.',
        params,
      );
    }
    return [];
  }
  const allocations = requestedAllocations(line, request);
  if (!allocations) {
    throw transferError(
      'STOCK_TRANSFER_SHIP_SOURCE_REQUIRED',
      'Line requires sourceLocationId to ship.',
      params,
    );
  }
  if (
    line.source_location_id &&
    !allocations.some((entry) => entry.locationId === line.source_location_id)
  ) {
    throw transferError(
      'STOCK_TRANSFER_SOURCE_BIN_FROZEN',
      'Source bin of the line is frozen and cannot be changed.',
      params,
    );
  }
  assertSplitComplete(line, request, allocations);
  return allocations;
}

/** A split must name each bin once and add up to exactly the approved quantity. */
function assertSplitComplete(
  line: ShipSourceLine,
  request: ShipRequestLine | undefined,
  allocations: SourceAllocation[],
): void {
  if (!request?.sources) {
    return;
  }
  let assigned = new Decimal(0);
  for (const entry of allocations) {
    assertLineQuantityWhole(line, entry.quantity);
    assigned = assigned.add(entry.quantity);
  }
  const distinct = new Set(allocations.map((entry) => entry.locationId)).size;
  if (
    request.sourceLocationId ||
    distinct !== allocations.length ||
    !assigned.eq(line.approved_qty)
  ) {
    throw transferError(
      'STOCK_TRANSFER_SOURCE_SPLIT_MISMATCH',
      'The source bins must be distinct and add up to the approved quantity.',
      {
        lineId: line.id,
        sku: lineSku(line),
        assigned: assigned.toString(),
        requested: line.approved_qty.toString(),
      },
    );
  }
}

/** The line fields a ship writes; the split is stored only when more than one bin is used. */
export function shipSourceData(
  presetLocationId: string | null,
  allocations: SourceAllocation[] | undefined,
): { source_location_id: string | null; source_bins?: Prisma.InputJsonValue } {
  if (!allocations) {
    return { source_location_id: null };
  }
  const primary = presetLocationId ?? allocations[0].locationId;
  if (allocations.length === 1) {
    return { source_location_id: primary };
  }
  return {
    source_location_id: primary,
    source_bins: allocations.map((entry) => ({
      locationId: entry.locationId,
      quantity: entry.quantity.toString(),
      returnedQty: '0',
    })),
  };
}

/**
 * Books a returned quantity back to the bins it came from, in ship order, never
 * more per bin than it delivered. `parts` are the ledger movements, `sourceBins`
 * the updated split (null for a line without split).
 */
export function allocateReturn(
  line: { source_location_id: string | null; source_bins?: unknown },
  quantity: number,
): {
  parts: Array<{ locationId: string; quantity: number }>;
  sourceBins: SourceBinShare[] | null;
} {
  const shares = parseSourceBins(line.source_bins);
  if (shares.length === 0) {
    return {
      parts: [{ locationId: line.source_location_id!, quantity }],
      sourceBins: null,
    };
  }
  let open = new Decimal(quantity);
  const parts: Array<{ locationId: string; quantity: number }> = [];
  const sourceBins = shares.map((share) => {
    const take = Decimal.min(
      open,
      new Decimal(share.quantity).minus(share.returnedQty),
    );
    if (take.lte(0)) {
      return share;
    }
    open = open.minus(take);
    parts.push({ locationId: share.locationId, quantity: take.toNumber() });
    return {
      ...share,
      returnedQty: new Decimal(share.returnedQty).add(take).toString(),
    };
  });
  return { parts, sourceBins };
}
