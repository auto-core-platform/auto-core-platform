import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { resolveActorLabel } from '../common/utils/actor-label.js';

/** An earlier, not reversed goods receipt with the same delivery note number (AUT-3133). */
export interface BookedDeliveryNote {
  bookedAt: Date;
  quantity: Prisma.Decimal;
  bookedBy: string | null;
}

const personSelect = (tenantId: string) =>
  ({
    firstName: true,
    lastName: true,
    employees: {
      where: { tenant_id: tenantId },
      select: { tenant_id: true, name: true },
    },
  }) as const;

/** `insensitive` compares with ILIKE, where `_` and `%` are wildcards: the rows are compared again here. */
const CANDIDATES = 50;

function sameNumber(stored: string | null, typed: string): boolean {
  return stored?.trim().toLowerCase() === typed.toLowerCase();
}

/**
 * Serializes receipts of one delivery note number per tenant until commit, so the second of two parallel bookings
 * sees the first. Take it before any other lock of the booking.
 */
export async function lockDeliveryNote(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reference: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const material = `delivery_note:${tenantId}:${reference.toLowerCase()}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${material}::text, 0))`;
}

async function findManualReceipt(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteIds: string[];
    itemId: string;
    reference: string;
  },
): Promise<BookedDeliveryNote | null> {
  const rows = await tx.inventoryTransaction.findMany({
    where: {
      tenant_id: scope.tenantId,
      site_id: { in: scope.siteIds },
      item_id: scope.itemId,
      type: 'PURCHASE_RECEIPT',
      reference_id: { equals: scope.reference, mode: 'insensitive' },
      reversal_of_transaction_id: null,
      reversed_by: { none: {} },
    },
    orderBy: { createdAt: 'desc' },
    take: CANDIDATES,
    select: {
      reference_id: true,
      quantity: true,
      createdAt: true,
      created_by: { select: personSelect(scope.tenantId) },
    },
  });
  const row = rows.find((r) => sameNumber(r.reference_id, scope.reference));
  if (!row) return null;
  return {
    bookedAt: row.createdAt,
    quantity: row.quantity,
    bookedBy: resolveActorLabel(row.created_by, scope.tenantId),
  };
}

async function findOrderReceipt(
  tx: Prisma.TransactionClient,
  tenantId: string,
  reference: string,
  where: Prisma.PurchaseReceiptWhereInput,
  itemId?: string,
): Promise<BookedDeliveryNote | null> {
  const receipts = await tx.purchaseReceipt.findMany({
    where: {
      ...where,
      tenant_id: tenantId,
      reversed_at: null,
      delivery_note_number: { equals: reference, mode: 'insensitive' },
    },
    orderBy: { createdAt: 'desc' },
    take: CANDIDATES,
    select: {
      delivery_note_number: true,
      createdAt: true,
      received_by_user: { select: personSelect(tenantId) },
      lines: {
        where: itemId
          ? { purchase_order_item: { catalog_item_id: itemId } }
          : {},
        select: { quantity: true },
      },
    },
  });
  const receipt = receipts.find((r) =>
    sameNumber(r.delivery_note_number, reference),
  );
  if (!receipt) return null;
  const [first, ...rest] = receipt.lines;
  if (!first) return null;
  return {
    bookedAt: receipt.createdAt,
    quantity: rest.reduce(
      (sum, line) => sum.plus(line.quantity),
      first.quantity,
    ),
    bookedBy: resolveActorLabel(receipt.received_by_user, tenantId),
  };
}

function refuse(reference: string, booked: BookedDeliveryNote | null): void {
  if (!booked) return;
  throw new ConflictException({
    code: 'DELIVERY_NOTE_ALREADY_BOOKED',
    message: 'This delivery note number is already booked.',
    reference,
    quantity: booked.quantity.toString(),
    bookedAt: booked.bookedAt.toISOString(),
    bookedBy: booked.bookedBy,
  });
}

/** Booking in one part: an earlier manual or purchase-order receipt of this part with the number. */
export async function assertItemDeliveryNoteNotBooked(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteIds: string[];
    itemId: string;
    reference: string;
  },
): Promise<void> {
  const { tenantId, siteIds, itemId, reference } = scope;
  const manual = await findManualReceipt(tx, scope);
  const ordered = await findOrderReceipt(
    tx,
    tenantId,
    reference,
    {
      purchase_order: { site_id: { in: siteIds } },
      lines: { some: { purchase_order_item: { catalog_item_id: itemId } } },
    },
    itemId,
  );
  const latest =
    manual && ordered
      ? manual.bookedAt > ordered.bookedAt
        ? manual
        : ordered
      : (manual ?? ordered);
  refuse(reference, latest);
}

/** Receiving a purchase order: an earlier receipt of the same supplier with the number. */
export async function assertVendorDeliveryNoteNotBooked(
  tx: Prisma.TransactionClient,
  scope: {
    tenantId: string;
    siteId: string;
    orderId: string;
    reference: string;
  },
): Promise<void> {
  const { tenantId, siteId, orderId, reference } = scope;
  const order = await tx.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { vendor_id: true },
  });
  // An unknown order is refused by the receipt itself.
  if (!order) return;
  refuse(
    reference,
    await findOrderReceipt(tx, tenantId, reference, {
      purchase_order: { vendor_id: order.vendor_id, site_id: siteId },
    }),
  );
}
