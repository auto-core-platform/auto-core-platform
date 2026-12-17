import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  addIsoDays,
  viennaIsoDay,
} from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';

/** The paper delivery a goods receipt belongs to; all fields optional (date defaults to today, UTC). */
export interface ReceiptDocumentInput {
  deliveryNoteNumber?: string;
  receivedOn?: string;
  note?: string;
  receivedByUserId?: string | null;
}

export interface ReceiptDocumentLineInput {
  poItemId: string;
  quantity: Prisma.Decimal;
}

function trimToNull(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

/** `YYYY-MM-DD` to the UTC midnight stored in the `@db.Date` column; no value means today. */
export function toReceivedOnDate(receivedOn: string | undefined): Date {
  if (receivedOn) {
    return new Date(`${receivedOn}T00:00:00.000Z`);
  }
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
}

/** A receipt needs lines and a delivery day no later than tomorrow in Vienna (one day of time zone slack). */
export function assertReceiptInput(
  itemCount: number,
  receivedOn: string | undefined,
  now: Date = new Date(),
): void {
  if (itemCount === 0) {
    throw new BadRequestException({
      code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ITEMS_REQUIRED,
      message: 'A goods receipt needs at least one item.',
    });
  }
  if (receivedOn && receivedOn > addIsoDays(viennaIsoDay(now), 1)) {
    throw new BadRequestException({
      code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_DATE_IN_FUTURE,
      message: 'The delivery date must not be in the future.',
    });
  }
}

export async function createReceiptDocument(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    document: ReceiptDocumentInput;
    lines: ReceiptDocumentLineInput[];
  },
): Promise<void> {
  const { document } = params;
  const receipt = await tx.purchaseReceipt.create({
    data: {
      tenant_id: params.tenantId,
      purchase_order_id: params.orderId,
      delivery_note_number: trimToNull(document.deliveryNoteNumber),
      received_on: toReceivedOnDate(document.receivedOn),
      note: trimToNull(document.note),
      received_by_user_id: document.receivedByUserId ?? null,
    },
    select: { id: true },
  });
  await tx.purchaseReceiptLine.createMany({
    data: params.lines.map((line) => ({
      tenant_id: params.tenantId,
      receipt_id: receipt.id,
      purchase_order_item_id: line.poItemId,
      quantity: line.quantity,
    })),
  });
}

/** Receipts of one purchase order of the active site, oldest first. */
export async function listReceiptDocuments(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException('Purchase Order not found');
  }
  const receipts = await prisma.purchaseReceipt.findMany({
    where: { tenant_id: tenantId, purchase_order_id: orderId },
    orderBy: [{ received_on: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    include: {
      lines: {
        select: { id: true, purchase_order_item_id: true, quantity: true },
        orderBy: { id: 'asc' },
      },
      received_by_user: {
        select: { id: true, firstName: true, lastName: true, email: true },
      },
    },
  });
  return receipts.map((receipt) => ({
    id: receipt.id,
    delivery_note_number: receipt.delivery_note_number,
    received_on: receipt.received_on.toISOString().slice(0, 10),
    note: receipt.note,
    received_by: receipt.received_by_user
      ? {
          id: receipt.received_by_user.id,
          name:
            [
              receipt.received_by_user.firstName,
              receipt.received_by_user.lastName,
            ]
              .filter(Boolean)
              .join(' ') || receipt.received_by_user.email,
        }
      : null,
    createdAt: receipt.createdAt,
    lines: receipt.lines.map((line) => ({
      purchase_order_item_id: line.purchase_order_item_id,
      quantity: line.quantity.toNumber(),
    })),
  }));
}
