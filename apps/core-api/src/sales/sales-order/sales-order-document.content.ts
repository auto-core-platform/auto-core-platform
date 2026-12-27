import { Prisma } from '@prisma/client';
import {
  planPickAllocation,
  type PickCandidate,
} from './sales-pick.helpers.js';

import Decimal = Prisma.Decimal;

export const SalesOrderDocumentKindEnum = {
  PickList: 'pick-list',
  DeliveryNote: 'delivery-note',
  OrderConfirmation: 'order-confirmation',
} as const;

export type SalesOrderDocumentKind =
  (typeof SalesOrderDocumentKindEnum)[keyof typeof SalesOrderDocumentKindEnum];

export interface PickListLine {
  catalogItemId: string | null;
  sku: string;
  name: string;
  /** Still to fetch from a bin: ordered minus set aside and already consumed. */
  toFetch: Prisma.Decimal;
  /** Already set aside on the pick location, per location code. */
  setAside: { binCode: string; quantity: Prisma.Decimal }[];
}

export interface PickListStock {
  /** Free stock of each article in the bins of the order's site. */
  candidates: ReadonlyMap<string, readonly PickCandidate[]>;
  defaultLocationIds: ReadonlyMap<string, string | null>;
}

export interface PickListRow {
  sku: string;
  name: string;
  quantity: string;
  /** Null when the site has no free stock for this quantity. */
  binCode: string | null;
}

const BINS_LAST = '\uffff';

/** Walking order: by bin code (no bin last), then part number. */
function byBin(a: PickListRow, b: PickListRow): number {
  return (
    (a.binCode ?? BINS_LAST).localeCompare(b.binCode ?? BINS_LAST, 'en', {
      numeric: true,
    }) || a.sku.localeCompare(b.sku, 'en')
  );
}

/**
 * One row per line and bin, in the bin order a real pick would use (ADR-0044 section 10).
 * Stock planned for an earlier line is not offered to a later one; what no bin covers is
 * listed without a bin. Nothing is reserved or moved.
 */
export function buildPickListRows(
  lines: readonly PickListLine[],
  stock: PickListStock,
): PickListRow[] {
  const planned = new Map<string, Prisma.Decimal>();
  const key = (itemId: string, locationId: string) => `${itemId}:${locationId}`;
  const rows = lines.flatMap((line) => {
    const { sku, name, catalogItemId } = line;
    const row = (quantity: Prisma.Decimal, binCode: string | null) => ({
      sku,
      name,
      quantity: quantity.toString(),
      binCode,
    });
    const setAside = line.setAside.map((s) => row(s.quantity, s.binCode));
    if (line.toFetch.lte(0)) return setAside;
    if (!catalogItemId) return [...setAside, row(line.toFetch, null)];

    const free = (stock.candidates.get(catalogItemId) ?? []).map((bin) => ({
      ...bin,
      free: bin.free.minus(
        planned.get(key(catalogItemId, bin.locationId)) ?? 0,
      ),
    }));
    const available = free.reduce(
      (sum, bin) => (bin.free.gt(0) ? sum.add(bin.free) : sum),
      new Decimal(0),
    );
    const covered = Decimal.min(line.toFetch, available);
    const plan =
      planPickAllocation(free, covered, [
        stock.defaultLocationIds.get(catalogItemId) ?? null,
      ]) ?? [];
    const fetched = plan.map((share) => {
      const used = key(catalogItemId, share.locationId);
      planned.set(used, share.quantity.add(planned.get(used) ?? 0));
      const bin = free.find((b) => b.locationId === share.locationId);
      return row(share.quantity, bin?.code ?? null);
    });
    const short = line.toFetch.minus(covered);
    return [
      ...setAside,
      ...fetched,
      ...(short.gt(0) ? [row(short, null)] : []),
    ];
  });
  return rows.sort(byBin);
}
