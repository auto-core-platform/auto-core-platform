import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  classifyLedgerReference,
  type LedgerReferenceRow,
} from './ledger-reference.js';
import type { InventoryValuationService } from './inventory-valuation.service.js';

import Decimal = Prisma.Decimal;

export const MANUAL_RECEIPT_REVERSAL_REFERENCE = 'manual-receipt-reversal';

/** Averages are stored with four decimals: the pool value is only exact up to this per unit. */
const AVERAGE_ROUNDING = new Decimal('0.00005');

type ReceiptRow = {
  id: string;
  item_id: string;
  location_id: string;
  site_id: string;
  type: LedgerReferenceRow['type'];
  quantity: Decimal;
  cost_basis: Decimal | null;
  reference_id: string | null;
  movement_group_id: string | null;
  parts_reservation_id: string | null;
  stock_transfer_id: string | null;
};

const notManual = () =>
  new BadRequestException({
    code: 'STOCK_RECEIPT_REVERSAL_NOT_MANUAL',
    message: 'Only manual goods receipts can be reversed here.',
  });

const consumed = () =>
  new ConflictException({
    code: 'STOCK_RECEIPT_REVERSAL_CONSUMED',
    message: 'The received quantity has already been used.',
  });

const reserved = () =>
  new ConflictException({
    code: 'STOCK_RECEIPT_REVERSAL_RESERVED',
    message: 'The received quantity is reserved.',
  });

/** Throws unless the receipt was typed in by hand (not booked by a document). */
async function assertBookedByHand(
  tx: Prisma.TransactionClient,
  tenantId: string,
  receipt: ReceiptRow,
): Promise<void> {
  if (
    receipt.quantity.lte(0) ||
    receipt.parts_reservation_id !== null ||
    receipt.stock_transfer_id !== null
  ) {
    throw notManual();
  }
  const ref = receipt.reference_id ?? '';
  const siteId = receipt.site_id;
  const [purchaseOrder, count, invoice, creditNote] = await Promise.all([
    tx.purchaseOrder.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, order_number: ref },
      select: { id: true },
    }),
    tx.inventoryCount.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, count_number: ref },
      select: { id: true },
    }),
    tx.invoice.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, invoice_number: ref },
      select: { id: true },
    }),
    tx.creditNote.findFirst({
      where: { tenant_id: tenantId, credit_number: ref },
      select: { id: true },
    }),
  ]);
  const asMap = (row: { id: string } | null) =>
    new Map(row ? [[ref, row.id]] : []);
  const { kind } = classifyLedgerReference(
    { ...receipt, stock_transfer: null, workOrder: null },
    {
      purchaseOrders: asMap(purchaseOrder),
      inventoryCounts: asMap(count),
      invoices: asMap(invoice),
      creditNotes: asMap(creditNote),
      // A receipt never names a handover.
      salesDeliveries: new Map(),
    },
  );
  if (kind === 'PURCHASE_ORDER') {
    throw new BadRequestException({
      code: 'STOCK_RECEIPT_REVERSAL_PURCHASE_ORDER',
      message: `Booked from purchase order ${ref}. Reverse it there.`,
      orderNumber: ref,
    });
  }
  if (kind !== 'MANUAL_RECEIPT' && kind !== 'DELIVERY_NOTE') throw notManual();
}

async function loadBinStock(
  tx: Prisma.TransactionClient,
  tenantId: string,
  receipt: ReceiptRow,
) {
  const stock = await tx.inventoryStock.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: receipt.site_id,
      catalog_item_id: receipt.item_id,
      location_id: receipt.location_id,
    },
    select: { quantity_on_hand: true, quantity_reserved: true },
  });
  return {
    onHand: new Decimal(stock?.quantity_on_hand ?? 0),
    reserved: new Decimal(stock?.quantity_reserved ?? 0),
  };
}

/** Quantity and value of the article's valuation pool in the receipt's legal entity. */
async function loadPool(
  tx: Prisma.TransactionClient,
  tenantId: string,
  receipt: ReceiptRow,
) {
  const site = await tx.site.findFirst({
    where: { tenant_id: tenantId, id: receipt.site_id },
    select: { legal_entity_id: true },
  });
  const pool = await tx.inventoryValuation.findFirst({
    where: {
      tenant_id: tenantId,
      legal_entity_id: site?.legal_entity_id ?? '',
      catalog_item_id: receipt.item_id,
    },
    select: { average_unit_cost: true, valued_quantity: true },
  });
  const quantity = new Decimal(pool?.valued_quantity ?? 0);
  const average = new Decimal(pool?.average_unit_cost ?? 0);
  return { quantity, value: quantity.mul(average.add(AVERAGE_ROUNDING)) };
}

/** The valuation pool must still hold the received quantity and its value. */
async function assertValueStillInPool(
  tx: Prisma.TransactionClient,
  tenantId: string,
  receipt: ReceiptRow,
): Promise<void> {
  // An unvalued receipt never entered the pool.
  if (receipt.cost_basis === null) return;
  const { quantity, value } = await loadPool(tx, tenantId, receipt);
  if (
    quantity.lt(receipt.quantity) ||
    value.lt(receipt.quantity.mul(receipt.cost_basis))
  ) {
    throw consumed();
  }
}

/**
 * Guards the reversal of a manual goods receipt. Takes the valuation lock first, so no
 * booking moves the pool between these checks and the counter-booking.
 */
export async function assertManualReceiptReversible(
  tx: Prisma.TransactionClient,
  valuationService: Pick<InventoryValuationService, 'lockForCostDecision'>,
  tenantId: string,
  receipt: ReceiptRow,
): Promise<void> {
  await assertBookedByHand(tx, tenantId, receipt);
  await valuationService.lockForCostDecision(tx, tenantId, [
    { siteId: receipt.site_id, itemId: receipt.item_id },
  ]);
  const stock = await loadBinStock(tx, tenantId, receipt);
  if (stock.onHand.lt(receipt.quantity)) throw consumed();
  if (stock.onHand.sub(stock.reserved).lt(receipt.quantity)) throw reserved();
  await assertValueStillInPool(tx, tenantId, receipt);
}

/** After the counter-booking (stock row locked): a reservation made meanwhile rolls it back. */
export async function assertReservationsStillCovered(
  tx: Prisma.TransactionClient,
  tenantId: string,
  receipt: ReceiptRow,
): Promise<void> {
  const stock = await loadBinStock(tx, tenantId, receipt);
  if (stock.onHand.lt(stock.reserved)) throw reserved();
}
