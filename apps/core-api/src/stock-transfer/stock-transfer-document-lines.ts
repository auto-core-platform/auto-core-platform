import { Prisma, StockTransferStatus } from '@prisma/client';
import { loadBinAvailability } from './stock-transfer-availability.js';
import type {
  StockTransferDocumentKind,
  StockTransferDocumentLine,
} from './stock-transfer-document.content.js';
import type { StockTransferWithSitesAndLines } from './stock-transfer-serializer.js';

import Decimal = Prisma.Decimal;

type TransferLineRow = StockTransferWithSitesAndLines['lines'][number];

export interface PickShare {
  code: string;
  quantity: string;
}

interface AvailableBin {
  locationId: string;
  code: string;
  qty: string;
}

/**
 * AUT-3547: the fewest bins that together cover `needed`, the line's preset bin
 * first. Null when one bin is enough or the site does not hold the quantity.
 */
export function suggestSplit(
  bins: AvailableBin[],
  needed: Decimal,
  presetLocationId: string | null,
): PickShare[] | null {
  const preset = bins.find((bin) => bin.locationId === presetLocationId);
  if (presetLocationId && !preset) {
    return null;
  }
  const others = bins
    .filter((bin) => bin !== preset)
    .sort(
      (a, b) =>
        new Decimal(b.qty).cmp(a.qty) || a.code.localeCompare(b.code, 'en'),
    );
  const ordered = preset ? [preset, ...others] : others;
  const shares: PickShare[] = [];
  let open = needed;
  for (const bin of ordered) {
    if (open.lte(0)) break;
    const take = Decimal.min(open, bin.qty);
    shares.push({ code: bin.code, quantity: take.toString() });
    open = open.minus(take);
  }
  return open.lte(0) && shares.length > 1 ? shares : null;
}

/** Bins to pick from for approved lines that no single bin covers; only the pick list of an approved transfer. */
export async function suggestPickSplits(
  client: Pick<
    Prisma.TransactionClient,
    'inventoryStock' | 'stockTransferReservation'
  >,
  tenantId: string,
  transfer: StockTransferWithSitesAndLines,
  kind: StockTransferDocumentKind,
): Promise<Map<string, PickShare[]>> {
  const splits = new Map<string, PickShare[]>();
  if (
    kind !== 'packing-slip' ||
    transfer.status !== StockTransferStatus.APPROVED
  ) {
    return splits;
  }
  const lines = transfer.lines.filter((line) => line.approved_qty.gt(0));
  const byItem = await loadBinAvailability(
    client,
    tenantId,
    transfer.from_site_id,
    [...new Set(lines.map((line) => line.catalog_item_id))],
    transfer.id,
  );
  for (const line of lines) {
    const shares = suggestSplit(
      byItem.get(line.catalog_item_id) ?? [],
      line.approved_qty,
      line.source_location_id,
    );
    if (shares) splits.set(line.id, shares);
  }
  return splits;
}

/** The bin column of an unsplit line; empty without access to the source bins. */
function singleBinRow(
  line: TransferLineRow,
  qty: Decimal,
  showBins: boolean,
): Pick<StockTransferDocumentLine, 'qty' | 'binCode'> {
  const code = line.source_location?.code;
  return { qty: qty.toString(), binCode: showBins && code ? code : null };
}

/** One document row per line and bin, so a split line names every bin with its quantity. */
export function buildDocumentLines(
  lines: TransferLineRow[],
  quantity: (line: TransferLineRow) => Decimal,
  options: { showBins: boolean; pickSplits: Map<string, PickShare[]> },
): StockTransferDocumentLine[] {
  return lines.flatMap((line) => {
    const split = options.showBins
      ? (line.source_split ?? options.pickSplits.get(line.id))
      : undefined;
    const rows = split
      ? split.map((share) => ({ qty: share.quantity, binCode: share.code }))
      : [singleBinRow(line, quantity(line), options.showBins)];
    const sku = line.catalog_item?.sku ?? '';
    const name = line.catalog_item?.name ?? '';
    return rows.map((row) => ({ sku, name, ...row }));
  });
}
