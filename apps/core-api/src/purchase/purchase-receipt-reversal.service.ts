import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PartsReservationStatus,
  Prisma,
  TransactionType,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { ConflictError } from '../common/errors/application-errors.js';
import { determineReceivedReservationStatus } from './purchase-receipt.helpers.js';
import {
  applyReversedReceiptStatus,
  bumpTaskVersion,
  lockOrderForReversal,
  undoReceiptStaging,
} from './purchase-receipt-reversal.helpers.js';
import {
  planReceiptReversal,
  REVERSAL_ORDER_INCLUDE,
  type ReversalOrder,
  type ReversalPlanLine,
} from './purchase-receipt-reversal.plan.js';
import { loadReversalStockState } from './purchase-receipt-reversal.queries.js';
import { recordPurchaseOrderAudit } from './purchase-order-audit.helpers.js';
import { purchaseOrderNotFound } from './purchase-order-not-found.js';
import { PURCHASE_ERROR_CODES } from './purchase.constants.js';

type Scope = { tenantId: string; siteId: string };

/**
 * Takes a whole goods receipt back in one transaction (AUT-3287): one negative ledger row per line at the unit
 * cost the receipt was booked with, the received quantity, the order status and the job reservation.
 */
@Injectable()
export class PurchaseReceiptReversalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly atp: AtpService,
  ) {}

  async reverse(
    orderId: string,
    receiptId: string,
    reason: string,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const user = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    await this.prisma.$transaction(async (tx) => {
      const scope = { tenantId, siteId };
      const order = await this.lockOrder(tx, scope, orderId, receiptId);
      const receipt = await tx.purchaseReceipt.findFirst({
        where: {
          id: receiptId,
          tenant_id: tenantId,
          purchase_order_id: orderId,
        },
        include: { lines: true },
      });
      if (!receipt) throw receiptNotFound();
      const state = await loadReversalStockState(tx, tenantId, siteId, [
        receipt,
      ]);
      const plan = planReceiptReversal({ receipt, order, ...state });
      if (plan.block !== null) {
        throw new ConflictException({
          code: plan.block,
          message: 'This goods receipt cannot be reversed.',
        });
      }
      await this.assertNoReturn(tx, tenantId, receiptId);
      await this.markReversed(tx, tenantId, receiptId, {
        reason,
        userId: user?.id ?? null,
      });
      for (const planned of plan.lines) {
        await this.reverseLine(tx, scope, order, planned, reason);
      }
      await this.assertNoOverReserved(tx, scope, plan.lines);
      await applyReversedReceiptStatus(tx, tenantId, order);
      // Like a receipt: the header is touched so the realtime event goes out (AUT-2508).
      await tx.purchaseOrder.update({
        where: { id: orderId },
        data: { updatedAt: new Date() },
        select: { id: true, site_id: true },
      });
      await recordPurchaseOrderAudit(tx, orderId, {
        before: { receipt_reversal_reason: null },
        after: { receipt_reversal_reason: reason },
      });
    });
  }

  private async loadOrder(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: Scope,
    orderId: string,
  ): Promise<ReversalOrder> {
    const order = await tx.purchaseOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      include: REVERSAL_ORDER_INCLUDE,
    });
    if (!order) throw purchaseOrderNotFound();
    return order;
  }

  /** The split slices of the receipt are locked with the line reservations. */
  private async lockOrder(
    tx: Prisma.TransactionClient,
    scope: Scope,
    orderId: string,
    receiptId: string,
  ): Promise<ReversalOrder> {
    const { tenantId } = scope;
    const snapshot = await this.loadOrder(tx, scope, orderId);
    const lines = await tx.purchaseReceiptLine.findMany({
      where: { tenant_id: tenantId, receipt_id: receiptId },
      select: { ledger_transaction_id: true },
    });
    const posted = await tx.inventoryTransaction.findMany({
      where: {
        tenant_id: tenantId,
        site_id: scope.siteId,
        id: {
          in: lines.flatMap((line) => line.ledger_transaction_id ?? []),
        },
      },
      select: { parts_reservation_id: true },
    });
    await lockOrderForReversal(
      tx,
      tenantId,
      snapshot,
      posted.flatMap((row) => row.parts_reservation_id ?? []),
    );
    return this.loadOrder(tx, scope, orderId);
  }

  /** A complaint moved goods of this receipt into the held stock and a return (AUT-3298). */
  private async assertNoReturn(
    tx: Prisma.TransactionClient,
    tenantId: string,
    receiptId: string,
  ): Promise<void> {
    const complaint = await tx.supplierReturn.findFirst({
      where: { tenant_id: tenantId, purchase_receipt_id: receiptId },
      select: { id: true },
    });
    if (complaint) {
      throw new ConflictException({
        code: 'PURCHASE_RECEIPT_HAS_RETURN',
        message: 'This receipt has a complaint and cannot be reversed.',
      });
    }
  }

  /** Guards against a second reversal of the same receipt (double click, repeated request). */
  private async markReversed(
    tx: Prisma.TransactionClient,
    tenantId: string,
    receiptId: string,
    by: { reason: string; userId: string | null },
  ): Promise<void> {
    const result = await tx.purchaseReceipt.updateMany({
      where: { id: receiptId, tenant_id: tenantId, reversed_at: null },
      data: {
        reversed_at: new Date(),
        reversed_by_user_id: by.userId,
        reversal_reason: by.reason,
      },
    });
    if (result.count !== 1) {
      throw new ConflictException({
        code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_ALREADY_REVERSED,
        message: 'This goods receipt was already reversed.',
      });
    }
  }

  private async reverseLine(
    tx: Prisma.TransactionClient,
    scope: Scope,
    order: ReversalOrder,
    planned: ReversalPlanLine,
    reason: string,
  ): Promise<void> {
    const { line, row, source } = planned;
    if (source === 'HELD') {
      // Release first: the ledger must not take stock that is still reserved.
      await this.atp.releaseOnHand(
        { stockId: planned.stockId, quantity: line.quantity },
        tx,
      );
    }
    await this.ledger.recordTransactions(
      [
        {
          itemId: row.item_id,
          locationId: row.location_id,
          quantity: line.quantity.neg(),
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: order.order_number,
          costBasis: row.cost_basis,
          note: reason,
          reversalOfTransactionId: row.id,
          partsReservationId: row.parts_reservation_id,
        },
      ],
      tx,
    );
    await this.lowerOrderLine(tx, scope.tenantId, planned);
    if (source === 'TOTE') {
      await undoReceiptStaging(
        tx,
        scope.tenantId,
        row.parts_reservation!,
        line.quantity,
        row.cost_basis,
      );
    }
    if (source === 'HELD') {
      await this.mergeSliceBack(tx, scope.tenantId, planned);
    }
  }

  private async lowerOrderLine(
    tx: Prisma.TransactionClient,
    tenantId: string,
    { item, line }: ReversalPlanLine,
  ): Promise<void> {
    const result = await tx.purchaseOrderItem.updateMany({
      where: {
        id: item.id,
        tenant_id: tenantId,
        quantity_received: item.quantity_received,
        // An invoice booked meanwhile would otherwise end above the received quantity.
        quantity_invoiced: item.quantity_invoiced,
      },
      data: {
        quantity_received: { decrement: line.quantity },
        ...(line.quantity_over_accepted.gt(0) && {
          quantity: { decrement: line.quantity_over_accepted },
          quantity_over_accepted: { decrement: line.quantity_over_accepted },
        }),
        ...(line.quantity_rejected.gt(0) && {
          quantity_rejected: { decrement: line.quantity_rejected },
        }),
      },
    });
    if (result.count !== 1) {
      throw new ConflictError('The purchase order line changed. Try again.');
    }
    // The next row of the same line is guarded against this new state.
    item.quantity_received = item.quantity_received.sub(line.quantity);
  }

  /** Gives the held quantity back to the order slice it was split from; an emptied slice is attached again. */
  private async mergeSliceBack(
    tx: Prisma.TransactionClient,
    tenantId: string,
    { item, line, row }: ReversalPlanLine,
  ): Promise<void> {
    const slice = row.parts_reservation!;
    const origin = item.parts_reservation!;
    const closed = await tx.partsReservation.updateMany({
      where: {
        tenant_id: tenantId,
        id: slice.id,
        status: PartsReservationStatus.OPEN,
        quantity: slice.quantity,
      },
      data: {
        quantity: new Prisma.Decimal(0),
        status: PartsReservationStatus.CANCELLED,
        detached_at: new Date(),
      },
    });
    const quantity = origin.quantity.add(line.quantity);
    const restored = await tx.partsReservation.updateMany({
      where: { tenant_id: tenantId, id: origin.id, quantity: origin.quantity },
      data: {
        quantity,
        status: determineReceivedReservationStatus(
          quantity,
          origin.quantity_received,
        ),
        detached_at: null,
      },
    });
    if (closed.count !== 1 || restored.count !== 1) {
      throw new ConflictError('The reservation changed. Try again.');
    }
    await bumpTaskVersion(
      tx,
      tenantId,
      origin.workshop_task_line_item.workshop_task_id,
    );
  }

  /** A reservation made while we booked must not end up above the stock that is left. */
  private async assertNoOverReserved(
    tx: Prisma.TransactionClient,
    { tenantId, siteId }: Scope,
    lines: readonly ReversalPlanLine[],
  ): Promise<void> {
    const stocks = await tx.inventoryStock.findMany({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: {
          in: lines.filter((l) => l.source !== 'TOTE').map((l) => l.stockId),
        },
      },
      select: { quantity_on_hand: true, quantity_reserved: true },
    });
    if (
      stocks.some((stock) => stock.quantity_on_hand.lt(stock.quantity_reserved))
    ) {
      throw new ConflictException({
        code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_REVERSAL_CONSUMED,
        message: 'The received goods are reserved or used up.',
      });
    }
  }
}

function receiptNotFound(): NotFoundException {
  return new NotFoundException({
    code: PURCHASE_ERROR_CODES.PURCHASE_RECEIPT_NOT_FOUND,
    message: 'Goods receipt not found.',
  });
}
