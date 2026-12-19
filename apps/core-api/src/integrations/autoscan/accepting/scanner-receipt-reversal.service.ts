import { Injectable } from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  PurchaseOrderStatus,
  TransactionType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  ConflictError,
  NotFoundError,
} from '../../../common/errors/application-errors.js';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../../../common/utils/status-transition.js';
import { LedgerService } from '../../../inventory/ledger.service.js';
import {
  lockPartsReservations,
  lockPurchaseOrderHeader,
  lockPurchaseOrderItems,
  lockWorkshopTaskLineItems,
  lockWorkshopTasks,
} from '../../../purchase/purchase-lock.helpers.js';
import {
  determinePostReceiptStatus,
  determineReceivedReservationStatus,
  isAllocatedReservation,
} from '../../../purchase/purchase-receipt.helpers.js';
import { lowerReceived, notYetStored } from '../storing/putaway-line.js';
import { acceptingRefusal } from './accepting-errors.js';
import {
  allocateReversal,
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
    const receipts = await this.openReceipts(tx, tenantId, lineId);
    const freeByBin = await this.freeStock(
      tx,
      tenantId,
      siteId,
      line.catalog_item_id,
      receipts,
    );
    const putaway = await notYetStored(tx, tenantId, lineId);
    const cap = reversalCap({
      receipts,
      freeByBin,
      notInvoiced: line.quantity_received.sub(line.quantity_invoiced),
      staged: reservation ? reservation.quantity_staged : null,
      notStored: putaway ? putaway.open : null,
    });
    if (request.quantity.gt(cap)) {
      throw acceptingRefusal('REVERSAL_ABOVE_CAP');
    }
    const parts = allocateReversal(receipts, freeByBin, request.quantity);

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
    if (reservation) {
      await this.undoStaging(tx, tenantId, reservation, request.quantity);
    }
    await this.updateStatus(tx, tenantId, order);
  }

  private async lockOrder(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    orderId: string,
  ): Promise<void> {
    const snapshot = await this.loadOrder(tx, tenantId, siteId, orderId);
    const reservations = snapshot.items.flatMap((item) =>
      item.parts_reservation ? [item.parts_reservation] : [],
    );
    await lockWorkshopTasks(tx, tenantId, [
      ...new Set(
        reservations.map((r) => r.workshop_task_line_item.workshop_task_id),
      ),
    ]);
    await lockWorkshopTaskLineItems(tx, tenantId, [
      ...new Set(reservations.map((r) => r.workshop_task_line_item.id)),
    ]);
    await lockPartsReservations(
      tx,
      tenantId,
      reservations.map((r) => r.id),
    );
    await lockPurchaseOrderHeader(tx, tenantId, orderId);
    await lockPurchaseOrderItems(
      tx,
      tenantId,
      snapshot.items.map((item) => item.id),
    );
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
    lineId: string,
  ): Promise<OpenReceipt[]> {
    const receipts = await tx.scannerReceipt.findMany({
      where: { tenant_id: tenantId, purchase_order_item_id: lineId },
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      include: { reversals: { select: { quantity: true } } },
    });
    return receipts.map((receipt) => ({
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

  /** Undoes the job-tote staging of a reserved line: received and staged go down, a covered slice is ORDERED again. */
  private async undoStaging(
    tx: Prisma.TransactionClient,
    tenantId: string,
    reservation: {
      id: string;
      quantity: Decimal;
      quantity_received: Decimal;
      quantity_staged: Decimal;
      workshop_task_line_item: { id: string; workshop_task_id: string };
    },
    quantity: Decimal,
  ): Promise<void> {
    const remaining = reservation.quantity_received.sub(quantity);
    const result = await tx.partsReservation.updateMany({
      where: {
        id: reservation.id,
        tenant_id: tenantId,
        status: {
          in: [PartsReservationStatus.ORDERED, PartsReservationStatus.STAGED],
        },
        detached_at: null,
        quantity_received: reservation.quantity_received,
      },
      data: {
        quantity_received: { decrement: quantity },
        quantity_staged: { decrement: quantity },
        status: determineReceivedReservationStatus(
          reservation.quantity,
          remaining,
        ),
        ...(remaining.lte(0) ? { tote_cost_basis: null } : {}),
      },
    });
    if (result.count !== 1) {
      throw new ConflictError('The reservation changed. Try again.');
    }
    if (remaining.lt(reservation.quantity)) {
      // Not fully in the tote any more: the line is open again (AUT-2760).
      await tx.workshopTaskLineItem.updateMany({
        where: {
          tenant_id: tenantId,
          id: reservation.workshop_task_line_item.id,
          part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
        },
        data: {
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        },
      });
    }
    await tx.workshopTask.updateMany({
      where: {
        tenant_id: tenantId,
        id: reservation.workshop_task_line_item.workshop_task_id,
      },
      data: { line_items_version: { increment: 1 } },
    });
  }

  private async updateStatus(
    tx: Prisma.TransactionClient,
    tenantId: string,
    order: { id: string; status: PurchaseOrderStatus },
  ): Promise<void> {
    const items = await tx.purchaseOrderItem.findMany({
      where: { tenant_id: tenantId, purchase_order_id: order.id },
      select: { quantity: true, quantity_received: true },
    });
    const next = determinePostReceiptStatus(items, order.status);
    if (next === order.status) {
      return;
    }
    await guardedStatusUpdate(bindStatusUpdateMany(tx.purchaseOrder), {
      id: order.id,
      tenantId,
      from: order.status,
      to: next,
      conflictMessage:
        'Purchase order status changed concurrently. Please refresh and try again.',
    });
  }
}
