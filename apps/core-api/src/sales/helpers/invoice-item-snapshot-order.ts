import type { InvoiceStatus } from '@prisma/client';

type SnapshotOrderable = {
  status: InvoiceStatus;
  snapshot: unknown;
  items: Array<{ id: string; position: number }>;
};

function snapshotItemIds(snapshot: unknown): string[] | null {
  const items = (snapshot as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return null;
  const ids = items.map((item) => (item as { id?: unknown } | null)?.id);
  return ids.every((id): id is string => typeof id === 'string') ? ids : null;
}

/**
 * Legacy issued invoices have position 0 on every line, while the PDF and MCP show the order frozen
 * in the snapshot. Reads of such invoices follow the snapshot, so the detail view matches the
 * document the customer received (AUT-2540). Drafts and invoices with positions are left as they are.
 */
export function orderItemsBySnapshot<T extends SnapshotOrderable>(
  invoice: T,
): T {
  if (
    invoice.status === 'DRAFT' ||
    invoice.items.length < 2 ||
    invoice.items.some((item) => item.position !== 0)
  ) {
    return invoice;
  }
  const ids = snapshotItemIds(invoice.snapshot);
  if (
    !ids ||
    ids.length !== invoice.items.length ||
    new Set(ids).size !== ids.length
  ) {
    return invoice;
  }
  const rank = new Map(ids.map((id, index) => [id, index]));
  if (invoice.items.some((item) => !rank.has(item.id))) return invoice;
  return {
    ...invoice,
    items: [...invoice.items].sort((a, b) => rank.get(a.id)! - rank.get(b.id)!),
  };
}
