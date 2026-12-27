import {
  InvoiceItemNonRevenue,
  type Prisma,
  type VehicleNovaEntry,
} from '@prisma/client';
import { NOVA_HISTORY_ORDER } from '../nova-status/vehicle-nova-status.helpers.js';

type InvoiceRef = { tenantId: string; invoiceId: string };

/** The NoVA item of a vehicle sale invoice, or null. */
async function findSoldNova(
  tx: Prisma.TransactionClient,
  { tenantId, invoiceId }: InvoiceRef,
) {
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
  if (!item || !saleId || !vehicleId) return null;
  return { id: item.id, quantity: item.quantity, saleId, vehicleId };
}

async function isCreditedInFull(
  tx: Prisma.TransactionClient,
  tenantId: string,
  item: { id: string; quantity: Prisma.Decimal },
): Promise<boolean> {
  const credited = await tx.creditNoteItem.aggregate({
    where: {
      tenant_id: tenantId,
      original_invoice_item_id: item.id,
      // A reversed credit note has the status REVERSED and no longer counts.
      credit_note: { status: 'FINALIZED' },
    },
    _sum: { quantity: true },
  });
  return Boolean(credited._sum.quantity?.gte(item.quantity));
}

/**
 * The entry to repeat: the one before the sale after a full credit, the sale's `PAID` once that credit is
 * reversed. Null when the history already fits, or another entry is newer.
 */
function followUp(
  entries: readonly VehicleNovaEntry[],
  saleId: string,
  full: boolean,
): { restore: VehicleNovaEntry | undefined } | null {
  const latest = entries[0];
  if (latest?.vehicle_sale_id !== saleId) return null;
  const wasCounter = latest.status !== 'PAID' || latest.source !== 'OWN_SALE';
  if (full === wasCounter) return null;
  const isSold = (entry: VehicleNovaEntry) =>
    entry.vehicle_sale_id === saleId && entry.source === 'OWN_SALE';
  if (!full) return { restore: entries.find(isSold) };
  const before = entries.slice(entries.findIndex(isSold) + 1);
  return { restore: before.find((entry) => entry.vehicle_sale_id !== saleId) };
}

/** The status fields of an earlier entry; without one the status is unknown again. */
function statusOf(entry: VehicleNovaEntry | undefined) {
  if (!entry) return { status: 'UNKNOWN' as const };
  const {
    status,
    paid_on,
    amount,
    source,
    reason,
    document_storage_bucket,
    document_storage_key,
    document_filename,
    document_content_type,
  } = entry;
  return {
    status,
    paid_on,
    amount,
    source,
    reason,
    document_storage_bucket,
    document_storage_key,
    document_filename,
    document_content_type,
  };
}

/**
 * AUT-4555: follows the credit notes of a sale invoice. Once the NoVA amount is credited in full the car gets
 * a counter entry with the status from before the sale; a reversed credit note puts `PAID` back. A later change
 * of the status (by hand, by a purchase) stays, because it is newer information about the car.
 */
export async function syncSaleNovaStatus(
  tx: Prisma.TransactionClient,
  input: InvoiceRef & { actorId: () => Promise<string | undefined> },
): Promise<void> {
  const { tenantId } = input;
  const item = await findSoldNova(tx, input);
  if (!item) return;
  const entries = await tx.vehicleNovaEntry.findMany({
    where: { tenant_id: tenantId, vehicle_id: item.vehicleId },
    orderBy: NOVA_HISTORY_ORDER,
  });
  const next = followUp(
    entries,
    item.saleId,
    await isCreditedInFull(tx, tenantId, item),
  );
  if (!next) return;
  await tx.vehicleNovaEntry.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: item.vehicleId,
      vehicle_sale_id: item.saleId,
      ...statusOf(next.restore),
      created_by_user_id: (await input.actorId()) ?? null,
    },
  });
}
