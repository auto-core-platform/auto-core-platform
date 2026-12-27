import type { UpdateStockTransferDto } from './dto/stock-transfer.dto.js';
import type {
  StockTransferChangedField,
  StockTransferEventPayload,
} from './stock-transfer-events.js';
import type { StockTransferWithSitesAndLines } from './stock-transfer-serializer.js';

interface EditedHeader {
  note: string | null;
  needed_by: Date | null;
  workshop_order_id: string | null;
}

/** What the sender reads in the history: added, removed (quantity 0) and changed positions, changed fields. */
export function diffTransferRequest(
  transfer: StockTransferWithSitesAndLines,
  dto: Pick<UpdateStockTransferDto, 'lines'>,
  header: EditedHeader,
  parts: ReadonlyMap<string, { sku: string; name: string }>,
): {
  lines: StockTransferEventPayload['lines'];
  changedFields: StockTransferChangedField[];
} {
  const before = new Map(
    transfer.lines.map((line) => [line.catalog_item_id, line]),
  );
  const lines: StockTransferEventPayload['lines'] = [];
  for (const wanted of dto.lines) {
    const line = before.get(wanted.catalogItemId);
    if (line?.requested_qty.eq(wanted.requestedQty)) continue;
    const part = parts.get(wanted.catalogItemId);
    lines.push({
      sku: part?.sku ?? null,
      name: part?.name ?? null,
      quantity: String(wanted.requestedQty),
      previousQuantity: line?.requested_qty.toString() ?? '0',
    });
  }
  const kept = new Set(dto.lines.map((line) => line.catalogItemId));
  for (const line of transfer.lines) {
    if (kept.has(line.catalog_item_id)) continue;
    lines.push({
      sku: line.catalog_item?.sku ?? null,
      name: line.catalog_item?.name ?? null,
      quantity: '0',
      previousQuantity: line.requested_qty.toString(),
    });
  }
  const changed: Array<[StockTransferChangedField, boolean]> = [
    ['note', header.note !== transfer.note],
    ['neededBy', header.needed_by?.getTime() !== transfer.needed_by?.getTime()],
    ['workshopOrder', header.workshop_order_id !== transfer.workshop_order_id],
  ];
  return {
    lines,
    changedFields: changed.filter(([, dirty]) => dirty).map(([name]) => name),
  };
}
