import type { PrismaClient } from '@prisma/client';

export type InvoiceItemPositionBackfillOptions = {
  execute: boolean;
  tenantId?: string;
};

export type InvoiceItemPositionBackfillSummary = {
  /** Invoices whose lines all have position 0 and a snapshot to take the order from, per status. */
  invoicesByStatus: Record<string, number>;
  /** Invoices skipped because the snapshot does not list every line. */
  skippedIncompleteSnapshot: number;
  itemsUpdated: number;
};

type SnapshotItems = { items?: Array<{ id?: unknown }> } | null;

/**
 * AUT-2540: issued/paid invoices created before positions were assigned have position 0 on every
 * line. Takes the order from the frozen snapshot (what the PDF shows) and writes only
 * `invoice_items.position`. Drafts are never touched (regenerating the draft sets the order).
 * Dry-run by default; run on QA first, production needs explicit approval.
 */
export async function backfillInvoiceItemPositions(
  prisma: PrismaClient,
  options: InvoiceItemPositionBackfillOptions,
): Promise<InvoiceItemPositionBackfillSummary> {
  const summary: InvoiceItemPositionBackfillSummary = {
    invoicesByStatus: {},
    skippedIncompleteSnapshot: 0,
    itemsUpdated: 0,
  };
  const invoices = await prisma.invoice.findMany({
    where: {
      status: { not: 'DRAFT' },
      ...(options.tenantId ? { tenant_id: options.tenantId } : {}),
      items: { some: {}, none: { position: { not: 0 } } },
    },
    select: {
      id: true,
      tenant_id: true,
      status: true,
      snapshot: true,
      items: { select: { id: true } },
    },
    orderBy: { id: 'asc' },
  });

  for (const invoice of invoices) {
    const snapshotIds = ((invoice.snapshot as SnapshotItems)?.items ?? []).map(
      (item) => item.id,
    );
    const itemIds = new Set(invoice.items.map((item) => item.id));
    const complete =
      invoice.items.length > 1 &&
      snapshotIds.length === itemIds.size &&
      snapshotIds.every((id) => typeof id === 'string' && itemIds.has(id));
    if (!complete) {
      if (invoice.items.length > 1) summary.skippedIncompleteSnapshot += 1;
      continue;
    }
    summary.invoicesByStatus[invoice.status] =
      (summary.invoicesByStatus[invoice.status] ?? 0) + 1;
    if (!options.execute) continue;
    await prisma.$transaction(async (tx) => {
      for (const [position, id] of (snapshotIds as string[]).entries()) {
        const result = await tx.invoiceItem.updateMany({
          where: { id, invoice_id: invoice.id, tenant_id: invoice.tenant_id },
          data: { position },
        });
        summary.itemsUpdated += result.count;
      }
    });
  }
  return summary;
}
