import { Injectable } from '@nestjs/common';
import {
  Prisma,
  SupplierReturnReason,
  SupplierReturnSource,
} from '@prisma/client';
import { deliveryUnitCost } from '../purchase-receipt-cost.helpers.js';
import { dropFromJobSlice } from './supplier-return-job-slice.js';
import { lastReceivedDay } from './supplier-return-received-day.js';
import { returnInvalid } from './supplier-return.errors.js';
import {
  SupplierReturnStockService,
  type StockScope,
} from './supplier-return-stock.service.js';
import {
  SupplierReturnWriterService,
  type NewReturnLine,
} from './supplier-return-writer.service.js';

import Decimal = Prisma.Decimal;

type Tx = Prisma.TransactionClient;

export interface ReceiptComplaint {
  itemId: string;
  quantity: number;
  reason: SupplierReturnReason;
  /** The units stay open on the order line for a redelivery. */
  keepOpen?: boolean;
  /** Price of this delivery when it differs from the order line (AUT-3291). */
  unitCost?: number;
}

export interface WrongPartDelivery {
  partNumber?: string;
  description: string;
  quantity: number;
}

export interface ReceiptIntake {
  complaints?: ReceiptComplaint[];
  wrongParts?: WrongPartDelivery[];
}

export function intakeSize(intake: ReceiptIntake | undefined): number {
  return (intake?.complaints?.length ?? 0) + (intake?.wrongParts?.length ?? 0);
}

/** Received units of a line the counter decided to send back (AUT-4512). */
export interface SendBackLine {
  itemId: string;
  quantity: Prisma.Decimal;
}

export interface ReceiptContext extends StockScope {
  vendorId: string;
  orderId: string;
  orderNumber: string;
  receiptId?: string;
  receivedDay: string;
  userId?: string | null;
  /** The general bin of the receipt: where the goods go when the complaint is withdrawn. */
  binId: string;
}

/** Turns the complaints of a goods receipt into held stock and one open return to the supplier. */
@Injectable()
export class SupplierReturnReceiptService {
  constructor(
    private readonly stock: SupplierReturnStockService,
    private readonly writer: SupplierReturnWriterService,
  ) {}

  async record(
    tx: Tx,
    context: ReceiptContext,
    intake: ReceiptIntake,
    sendBack: SendBackLine[] = [],
  ): Promise<void> {
    for (const line of sendBack) {
      await this.sendBack(tx, context, line);
    }
    if (intakeSize(intake) === 0) return;
    const complaints = intake.complaints ?? [];
    const items = await tx.purchaseOrderItem.findMany({
      where: {
        tenant_id: context.tenantId,
        purchase_order_id: context.orderId,
        id: { in: complaints.map((complaint) => complaint.itemId) },
      },
      include: {
        catalog_item: { select: { sku: true, name: true, brand_id: true } },
      },
    });
    const lines: NewReturnLine[] = [];
    for (const complaint of complaints) {
      const item = items.find((row) => row.id === complaint.itemId);
      if (!item) throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
      lines.push(await this.holdComplaint(tx, context, item, complaint));
    }
    lines.push(...(await this.wrongPartLines(tx, context, intake)));
    await this.writer.create(tx, {
      tenantId: context.tenantId,
      siteId: context.siteId,
      vendorId: context.vendorId,
      source: SupplierReturnSource.GOODS_RECEIPT,
      purchaseOrderId: context.orderId,
      purchaseReceiptId: context.receiptId,
      userId: context.userId,
      lines: lines.map((line) => ({
        ...line,
        receivedDay: context.receivedDay,
      })),
    });
  }

  /**
   * Goods already on the shelf that the counter wants to send back: they are held and listed in a return.
   * Nothing is created when none of them is free any more.
   */
  async sendBack(
    tx: Tx,
    context: Omit<
      ReceiptContext,
      'receiptId' | 'receivedDay' | 'userId' | 'binId' | 'orderNumber'
    > & { receivedDay?: string },
    { itemId, quantity }: SendBackLine,
  ): Promise<void> {
    const item = await tx.purchaseOrderItem.findFirst({
      where: {
        id: itemId,
        tenant_id: context.tenantId,
        purchase_order_id: context.orderId,
      },
      include: {
        catalog_item: { select: { sku: true, name: true, brand_id: true } },
      },
    });
    if (!item) return;
    const pieces = await this.stock.findFreeStock(
      tx,
      context,
      item.catalog_item_id,
      quantity,
    );
    if (pieces.length === 0) return;
    for (const piece of pieces) {
      await this.stock.hold(
        tx,
        context,
        {
          itemId: item.catalog_item_id,
          quantity: piece.quantity,
          unitCost: item.unit_cost,
        },
        piece.locationId,
      );
    }
    const receivedDay =
      context.receivedDay ??
      (await lastReceivedDay(tx, context.tenantId, { orderLineId: item.id }));
    await this.writer.create(tx, {
      tenantId: context.tenantId,
      siteId: context.siteId,
      vendorId: context.vendorId,
      source: SupplierReturnSource.COUNTER_CANCELLATION,
      purchaseOrderId: context.orderId,
      lines: pieces.map((piece) => ({
        catalogItemId: item.catalog_item_id,
        purchaseOrderItemId: item.id,
        partNumber: item.catalog_item.sku,
        description: item.catalog_item.name,
        reason: SupplierReturnReason.NOT_NEEDED,
        quantity: piece.quantity,
        unitCost: item.unit_cost,
        brandId: item.catalog_item.brand_id,
        stocked: true,
        sourceLocationId: piece.locationId,
        receivedDay,
      })),
    });
  }

  /**
   * Books the complained units as held stock. Surplus and units kept open for a redelivery do not count
   * as received on the order line.
   */
  private async holdComplaint(
    tx: Tx,
    context: ReceiptContext,
    item: Prisma.PurchaseOrderItemGetPayload<{
      include: {
        catalog_item: { select: { sku: true; name: true; brand_id: true } };
      };
    }>,
    complaint: ReceiptComplaint,
  ): Promise<NewReturnLine> {
    const quantity = new Decimal(complaint.quantity);
    const unitCost = deliveryUnitCost(item.unit_cost, complaint.unitCost);
    const surplus = complaint.reason === SupplierReturnReason.SURPLUS;
    const counts = !surplus && !complaint.keepOpen;
    if (!surplus) {
      const open = item.quantity.sub(item.quantity_received);
      if (quantity.gt(open)) {
        throw returnInvalid('SUPPLIER_RETURN_QUANTITY_INVALID');
      }
    }
    if (counts) {
      await tx.purchaseOrderItem.updateMany({
        where: { id: item.id, tenant_id: context.tenantId },
        data: { quantity_received: { increment: quantity } },
      });
      await dropFromJobSlice(tx, context.tenantId, item.id, quantity);
    }
    await this.stock.receiveBlocked(
      tx,
      context,
      {
        itemId: item.catalog_item_id,
        quantity,
        unitCost,
      },
      context.orderNumber,
    );
    return {
      catalogItemId: item.catalog_item_id,
      purchaseOrderItemId: item.id,
      partNumber: item.catalog_item.sku,
      description: item.catalog_item.name,
      reason: complaint.reason,
      quantity,
      unitCost,
      brandId: item.catalog_item.brand_id,
      stocked: true,
      sourceLocationId: context.binId,
      uncountedQuantity: counts || surplus ? new Decimal(0) : quantity,
    };
  }

  /** A part that is not on the order: never stocked, only listed for the supplier. */
  private async wrongPartLines(
    tx: Tx,
    context: ReceiptContext,
    intake: ReceiptIntake,
  ): Promise<NewReturnLine[]> {
    const parts = intake.wrongParts ?? [];
    const numbers = parts.flatMap((part) => part.partNumber?.trim() || []);
    const known = await tx.catalogItem.findMany({
      where: { tenant_id: context.tenantId, sku: { in: numbers } },
      select: { id: true, sku: true, name: true, brand_id: true },
    });
    return parts.map((part) => {
      const number = part.partNumber?.trim();
      const item = known.find((row) => row.sku === number);
      return {
        catalogItemId: item?.id,
        partNumber: number || undefined,
        description: part.description.trim() || (item?.name ?? number ?? ''),
        reason: SupplierReturnReason.WRONG_PART,
        quantity: new Decimal(part.quantity),
        brandId: item?.brand_id,
        stocked: false,
      };
    });
  }
}
