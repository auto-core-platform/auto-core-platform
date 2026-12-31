import {
  isInvoiceSnapshotV3,
  type InvoiceSnapshotV3Delivery,
} from '../invoice-snapshot-v3.js';

type InvoiceRow = { snapshot?: unknown; legal_entity?: unknown };

/**
 * The delivery notes of a collective invoice and the delivery of each line, read from the snapshot.
 * Only the detail read loads the legal entity; lists stay without this block.
 */
export function collectiveInvoiceDetail(
  { snapshot, legal_entity }: InvoiceRow,
  items: readonly unknown[] | undefined,
): { collective_deliveries?: InvoiceSnapshotV3Delivery[]; items?: unknown[] } {
  if (!legal_entity || !isInvoiceSnapshotV3(snapshot)) return {};
  const deliveryIds = new Map(
    snapshot.items.map((item) => [item.id, item.delivery_id]),
  );
  return {
    collective_deliveries: snapshot.deliveries,
    ...(items
      ? {
          items: items.map((item) => {
            const row = item as { id: string };
            return { ...row, delivery_id: deliveryIds.get(row.id) };
          }),
        }
      : {}),
  };
}
