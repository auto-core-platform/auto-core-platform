import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  addIsoDays,
  viennaIsoDay,
} from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';
import { resolveActorLabel } from '../common/utils/actor-label.js';
import { recordPurchaseOrderAudit } from './purchase-order-audit.helpers.js';
import {
  planReceiptReversal,
  REVERSAL_ORDER_INCLUDE,
} from './purchase-receipt-reversal.plan.js';
import { loadReversalStockState } from './purchase-receipt-reversal.queries.js';
import { siteDayDate } from '../common/i18n/vienna-date-time.js';

/** The paper delivery a goods receipt belongs to; all fields optional (date defaults to today, UTC). */
export interface ReceiptDocumentInput {
  deliveryNoteNumber?: string;
  receivedOn?: string;
  note?: string;
  /** The member saw that the delivery note number is already booked and books anyway (AUT-3133). */
  confirmDuplicateDeliveryNote?: boolean;
  receivedByUserId?: string | null;
}

export interface ReceiptDocumentLineInput {
  poItemId: string;
  quantity: Prisma.Decimal;
  /** The ledger row the line posted: without it the receipt cannot be reversed. */
  ledgerTransactionId?: string;
  overAccepted?: Prisma.Decimal;
  rejected?: Prisma.Decimal;
}

/** Fields of a booked receipt that can be corrected afterwards; absent means unchanged, empty means cleared. */
export interface ReceiptCorrectionInput {
  deliveryNoteNumber?: string;
  receivedOn?: string;
  note?: string;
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
  return siteDayDate(new Date());
}

/** A receipt needs lines and a delivery day no later than tomorrow in Vienna (one day of time zone slack). */
export function assertReceiptInput(
  /** Booked lines plus complaints and wrong parts. */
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
  assertReceiptDateNotInFuture(receivedOn, now);
}

function assertReceiptDateNotInFuture(
  receivedOn: string | undefined,
  now: Date = new Date(),
): void {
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
): Promise<string> {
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
      ledger_transaction_id: line.ledgerTransactionId ?? null,
      quantity_over_accepted: line.overAccepted,
      quantity_rejected: line.rejected,
    })),
  });
  return receipt.id;
}

/** The columns a correction really changes, with their old values. */
function receiptCorrection(
  receipt: {
    delivery_note_number: string | null;
    received_on: Date;
    note: string | null;
  },
  input: ReceiptCorrectionInput,
) {
  const next = {
    delivery_note_number:
      input.deliveryNoteNumber === undefined
        ? receipt.delivery_note_number
        : trimToNull(input.deliveryNoteNumber),
    received_on: input.receivedOn
      ? toReceivedOnDate(input.receivedOn)
      : receipt.received_on,
    note: input.note === undefined ? receipt.note : trimToNull(input.note),
  };
  const data: Partial<typeof next> = {};
  const before: Record<string, string | null> = {};
  const after: Record<string, string | null> = {};
  const day = (date: Date) => date.toISOString().slice(0, 10);
  if (next.delivery_note_number !== receipt.delivery_note_number) {
    data.delivery_note_number = next.delivery_note_number;
    before.receipt_delivery_note_number = receipt.delivery_note_number;
    after.receipt_delivery_note_number = next.delivery_note_number;
  }
  if (day(next.received_on) !== day(receipt.received_on)) {
    data.received_on = next.received_on;
    before.receipt_received_on = day(receipt.received_on);
    after.receipt_received_on = day(next.received_on);
  }
  if (next.note !== receipt.note) {
    data.note = next.note;
    before.receipt_note = receipt.note;
    after.receipt_note = next.note;
  }
  return { data, before, after };
}

/** Corrects delivery note number, date or note of a receipt and writes old and new value to the order history. */
export async function correctReceiptDocument(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
  receiptId: string,
  input: ReceiptCorrectionInput,
): Promise<void> {
  assertReceiptDateNotInFuture(input.receivedOn);
  await prisma.$transaction(async (tx) => {
    const receipt = await tx.purchaseReceipt.findFirst({
      where: {
        id: receiptId,
        tenant_id: tenantId,
        purchase_order_id: orderId,
        purchase_order: { tenant_id: tenantId, site_id: siteId },
      },
    });
    if (!receipt) {
      throw new NotFoundException({
        code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_NOT_FOUND,
        message: 'Goods receipt not found.',
      });
    }
    if (receipt.reversed_at) {
      throw new ConflictException({
        code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ALREADY_REVERSED,
        message: 'This goods receipt was already reversed.',
      });
    }
    const { data, before, after } = receiptCorrection(receipt, input);
    if (Object.keys(data).length === 0) return;
    await tx.purchaseReceipt.updateMany({
      where: { id: receiptId, tenant_id: tenantId },
      data,
    });
    await recordPurchaseOrderAudit(tx, orderId, { before, after });
  });
}

const receiptUserSelect = (tenantId: string) =>
  ({
    id: true,
    firstName: true,
    lastName: true,
    employees: {
      where: { tenant_id: tenantId },
      select: { tenant_id: true, name: true },
    },
  }) satisfies Prisma.UserSelect;

/** Receipts of one purchase order of the active site, oldest first. */
export async function listReceiptDocuments(
  prisma: PrismaService,
  tenantId: string,
  siteId: string,
  orderId: string,
) {
  const order = await prisma.purchaseOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    include: REVERSAL_ORDER_INCLUDE,
  });
  if (!order) {
    throw new NotFoundException('Purchase Order not found');
  }
  const userSelect = receiptUserSelect(tenantId);
  const receipts = await prisma.purchaseReceipt.findMany({
    where: { tenant_id: tenantId, purchase_order_id: orderId },
    orderBy: [{ received_on: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    include: {
      lines: { orderBy: { id: 'asc' } },
      received_by_user: { select: userSelect },
      reversed_by_user: { select: userSelect },
    },
  });
  const state = await loadReversalStockState(
    prisma,
    tenantId,
    siteId,
    receipts,
  );
  const toUser = (user: (typeof receipts)[number]['received_by_user']) =>
    user ? { id: user.id, name: resolveActorLabel(user, tenantId) } : null;
  return receipts.map((receipt) => ({
    id: receipt.id,
    delivery_note_number: receipt.delivery_note_number,
    received_on: receipt.received_on.toISOString().slice(0, 10),
    note: receipt.note,
    received_by: toUser(receipt.received_by_user),
    reversed: receipt.reversed_at
      ? {
          at: receipt.reversed_at,
          reason: receipt.reversal_reason,
          by: toUser(receipt.reversed_by_user),
        }
      : null,
    reversal_block: planReceiptReversal({ receipt, order, ...state }).block,
    createdAt: receipt.createdAt,
    lines: receipt.lines.map((line) => ({
      purchase_order_item_id: line.purchase_order_item_id,
      quantity: line.quantity.toNumber(),
    })),
  }));
}
