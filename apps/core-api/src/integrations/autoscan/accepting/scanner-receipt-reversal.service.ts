import { Injectable } from '@nestjs/common';
import { Prisma, PurchaseOrderStatus, TransactionType } from '@prisma/client';
import {
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import { LedgerService } from '../../../inventory/ledger.service.js';
import { isAllocatedReservation } from '../../../purchase/purchase-receipt.helpers.js';
import {
  applyReversedReceiptStatus,
  lockOrderForReversal,
  undoReceiptStaging,
} from '../../../purchase/purchase-receipt-reversal.helpers.js';
import { partsUnitCost } from '../../../purchase/purchase-receipt-cost.helpers.js';
import { lowerReceived, notYetStored } from '../storing/putaway-line.js';
import { acceptingRefusal } from './accepting-errors.js';
import {
  allocateReversal,
  limitToStaged,
  reversalCap,
  type OpenReceipt,
} from './receipt-reversal-plan.js';

import Decimal = Prisma.Decimal;

export type ReceiptReversalRequest = {
  tenantId: string;
  siteId: string;
  orderId: string;
  lineId: string;
  /** Positive: the quantity to take back. */
  quantity: Decimal;
};

const REVERSIBLE_STATUSES: readonly PurchaseOrderStatus[] = [
  PurchaseOrderStatus.SENT,
  PurchaseOrderStatus.PARTIAL,
  PurchaseOrderStatus.COMPLETED,
];

/**
 * Receipt reversal of a scanner mis-scan (ADR-0044 section 7, AS-2b). A negative `QuantityDifference` takes the
 * newest scanner receipts of the line back first: one negative `PURCHASE_RECEIPT` ledger row per receipt, at the
 * bin that receipt went to and at its unit cost (the valuation removes exactly that value), a
 * `ScannerReceiptReversal` per row, a lower `quantity_received`, the job-tote staging of a reserved line undone
 * and the order status back to `PARTIAL` or `SENT`. It runs inside the transaction of the scanner write, which
 * holds the line's advisory lock. Web receipts are never reversed here: only scanner receipts count.
 */
@Injectable()
export class ScannerReceiptReversalService {
  constructor(private readonly ledger: LedgerService) {}

  async reverse(
    tx: Prisma.TransactionClient,
    request: ReceiptReversalRequest,
  ): Promise<void> {
    const { tenantId, siteId, orderId, lineId } = request;
    await this.lockOrder(tx, tenantId, siteId, orderId);
    const order = await this.loadOrder(tx, tenantId, siteId, orderId);
    const line = order.items.find((item) => item.id === lineId);
    if (!line) {
      throw new NotFoundError('Purchase order line not found');
    }
    if (!REVERSIBLE_STATUSES.includes(order.status)) {
      throw new ConflictError('The purchase order is not receivable.');
    }

    const reservation = isAllocatedReservation(line.parts_reservation)
      ? line.parts_reservation
      : null;
    const receipts = await this.openReceipts(tx, tenantId, siteId, lineId);
    const freeByBin = await this.freeStock(
      tx,
      tenantId,
      siteId,
      line.catalog_item_id,
      receipts,
    );
    const putaway = await notYetStored(tx, tenantId, lineId);
    const staged = reservation?.quantity_staged ?? null;
    const cap = reversalCap({
      receipts,
      freeByBin,
      notInvoiced: line.quantity_received.sub(line.quantity_invoiced),
      staged,
      notStored: putaway ? putaway.open : null,
    });
    if (request.quantity.gt(cap)) {
      throw acceptingRefusal('REVERSAL_ABOVE_CAP');
    }
    const parts = allocateReversal(
      limitToStaged(receipts, staged),
      freeByBin,
      request.quantity,
    );

    const ledgerRows = await this.postLedgerRows(
      tx,
      siteId,
      order,
      line,
      parts,
    );
    await tx.scannerReceiptReversal.createMany({
      data: parts.map((part, index) => ({
        tenant_id: tenantId,
        scanner_receipt_id: part.receipt.id,
        ledger_transaction_id: ledgerRows[index],
        quantity: part.quantity,
      })),
    });
    await this.lowerReceived(tx, tenantId, line, request.quantity);
    if (putaway) {
      // What came out of the receiving bin is no longer waiting to be put away.
      const fromBin = parts
        .filter((part) => part.receipt.locationId === putaway.receivingBinId)
        .reduce((sum, part) => sum.add(part.quantity), new Decimal(0));
      await lowerReceived(tx, tenantId, lineId, fromBin);
    }
    await this.undoJobStaging(tx, tenantId, reservation, parts);
    await applyReversedReceiptStatus(tx, tenantId, order);
  }

  /** Only what came out of the job tote lowers the reservation; surplus stock does not (AUT-3293). */
  private async undoJobStaging(
    tx: Prisma.TransactionClient,
    tenantId: string,
    reservation: Parameters<typeof undoReceiptStaging>[2] | null,
    parts: ReturnType<typeof allocateReversal>,
  ): Promise<void> {
    if (!reservation) return;
    const jobParts = parts.filter((part) => !part.receipt.free);
    const fromJob = jobParts.reduce(
      (sum, part) => sum.add(part.quantity),
      new Decimal(0),
    );
    if (fromJob.gt(0)) {
      await undoReceiptStaging(
        tx,
        tenantId,
        reservation,
        fromJob,
        partsUnitCost(jobParts),
      );
    }
  }

  private async lockOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<void> {
    const snapshot = await this.loadOrder(tx, tenantId, siteId, orderId);
    await lockOrderForReversal(tx, tenantId, snapshot);
  }

  private async loadOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ) {
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: {
        items: {
          include: {
            parts_reservation: {
              include: {
                workshop_task_line_item: {
                  select: { id: true, workshop_task_id: true },
                },
              },
            },
          },
        },
      },
    });
    if (!order) {
      throw new NotFoundError('Purchase order not found');
    }
    return order;
  }

  /** The line's scanner receipts, newest first, each with what is still open after earlier reversals. */
  private async openReceipts(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    lineId: string,
  ): Promise<OpenReceipt[]> {
    const receipts = await tx.scannerReceipt.findMany({
      where: { tenant_id: tenantId, purchase_order_item_id: lineId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: { reversals: { select: { quantity: true } } },
    });
    const booked = await tx.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: { in: receipts.map((receipt) => receipt.ledger_transaction_id) },
      },
      select: { id: true, parts_reservation_id: true },
    });
    const freeRows = new Set(
      booked.filter((row) => !row.parts_reservation_id).map((row) => row.id),
    );
    return receipts.map((receipt) => ({
      free: freeRows.has(receipt.ledger_transaction_id),
      id: receipt.id,
      locationId: receipt.target_location_id,
      unitCost: receipt.unit_cost,
      ledgerTransactionId: receipt.ledger_transaction_id,
      open: receipt.reversals.reduce(
        (open, reversal) => open.sub(reversal.quantity),
        receipt.quantity,
      ),
    }));
  }

  /** Free stock (`on_hand − reserved`) of the article in each bin the receipts went to. */
  private async freeStock(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    itemId: string,
    receipts: readonly OpenReceipt[],
  ): Promise<Map<string, Decimal>> {
    const stocks = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        catalog_item_id: itemId,
        location_id: { in: [...new Set(receipts.map((r) => r.locationId))] },
      },
      select: {
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
      },
    });
    return new Map(
      stocks.map((stock) => [
        stock.location_id,
        stock.quantity_on_hand.sub(stock.quantity_reserved),
      ]),
    );
  }

  private async postLedgerRows(
    tx: Prisma.TransactionClient,
    siteId: string,
    order: { order_number: string },
    line: { catalog_item_id: string },
    parts: ReturnType<typeof allocateReversal>,
  ): Promise<string[]> {
    const originals = await tx.inventoryTransaction.findMany({
      where: {
        site_id: siteId,
        id: { in: parts.map((p) => p.receipt.ledgerTransactionId) },
      },
      select: { id: true, parts_reservation_id: true },
    });
    const reservationOf = new Map(
      originals.map((row) => [row.id, row.parts_reservation_id]),
    );
    return this.ledger.recordTransactions(
      parts.map((part) => ({
        itemId: line.catalog_item_id,
        locationId: part.receipt.locationId,
        quantity: part.quantity.neg(),
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: order.order_number,
        costBasis: part.receipt.unitCost,
        partsReservationId:
          reservationOf.get(part.receipt.ledgerTransactionId) ?? null,
      })),
      tx,
    );
  }

  private async lowerReceived(
    tx: Prisma.TransactionClient,
    tenantId: string,
    line: {
      id: string;
      quantity_received: Decimal;
      quantity_invoiced: Decimal;
    },
    quantity: Decimal,
  ): Promise<void> {
    const result = await tx.purchaseOrderItem.updateMany({
      where: {
        id: line.id,
        tenant_id: tenantId,
        quantity_received: line.quantity_received,
        // An invoice booked meanwhile would otherwise end above the received quantity.
        quantity_invoiced: line.quantity_invoiced,
      },
      data: { quantity_received: { decrement: quantity } },
    });
    if (result.count === 0) {
      throw new ConflictError('The purchase order line changed. Try again.');
    }
  }
}
