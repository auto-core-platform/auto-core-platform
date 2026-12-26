import { InvoiceItemNonRevenue, type Prisma } from '@prisma/client';
import { NOVA_HISTORY_ORDER } from '../nova-status/vehicle-nova-status.helpers.js';

/**
 * AUT-4555: follows the credit notes of a sale invoice. Once the NoVA amount is credited in full the car gets
 * a counter entry with the status from before the sale; a reversed credit note puts `PAID` back. A later change
 * of the status (by hand, by a purchase) stays, because it is newer information about the car.
 */
export async function syncSaleNovaStatus(
  tx: Prisma.TransactionClient,
  input: { tenantId: string; invoiceId: string; userId: string | null },
): Promise<void> {
  const { tenantId, invoiceId } = input;
  const item = await tx.invoiceItem.findFirst({
    where: {
      tenant_id: tenantId,
      invoice_id: invoiceId,
      non_revenue: InvoiceItemNonRevenue.NOVA,
    },
    select: {
      id: true,
      quantity: true,
      invoice: { select: { vehicle_sale_id: true, vehicle_id: true } },
    },
  });
  const saleId = item?.invoice.vehicle_sale_id;
  const vehicleId = item?.invoice.vehicle_id;
  if (!item || !saleId || !vehicleId) return;
  const credited = await tx.creditNoteItem.aggregate({
    where: {
      tenant_id: tenantId,
      original_invoice_item_id: item.id,
      // A reversed credit note has the status REVERSED and no longer counts.
      credit_note: { status: 'FINALIZED' },
    },
    _sum: { quantity: true },
  });
  const full = Boolean(credited._sum.quantity?.gte(item.quantity));

  const entries = await tx.vehicleNovaEntry.findMany({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: NOVA_HISTORY_ORDER,
  });
  const latest = entries[0];
  // Only the entries of this sale are followed up.
  if (latest?.vehicle_sale_id !== saleId) return;
  const wasCounter = latest.status !== 'PAID' || latest.source !== 'OWN_SALE';
  if (full === wasCounter) return;

  const own = entries.findIndex(
    (entry) => entry.vehicle_sale_id === saleId && entry.source === 'OWN_SALE',
  );
  const restore = full
    ? entries.slice(own + 1).find((entry) => entry.vehicle_sale_id !== saleId)
    : entries.find(
        (entry) =>
          entry.vehicle_sale_id === saleId && entry.source === 'OWN_SALE',
      );
  await tx.vehicleNovaEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      vehicle_sale_id: saleId,
      status: restore?.status ?? 'UNKNOWN',
      paid_on: restore?.paid_on ?? null,
      amount: restore?.amount ?? null,
      source: restore?.source ?? null,
      reason: restore?.reason ?? null,
      document_storage_bucket: restore?.document_storage_bucket ?? null,
      document_storage_key: restore?.document_storage_key ?? null,
      document_filename: restore?.document_filename ?? null,
      document_content_type: restore?.document_content_type ?? null,
      created_by_user_id: input.userId,
    },
  });
}
