import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PartCancellationStatus,
  PurchaseOrderStatus,
  SalesPartCancelDecision,
  type Prisma,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  executeDeleteItemFromPurchaseOrder,
  executeRemovePurchaseOrder,
} from '../../purchase/purchase-order-mutation.helpers.js';
import { lockPurchaseOrderForChange } from '../../purchase/purchase-order-locks.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { SupplierReturnReceiptService } from '../../purchase/supplier-return/supplier-return-receipt.service.js';
import { isAbandonedSupplierLine } from './counter-parts.helpers.js';

/** The clerk's answer for a supplier line whose sales order line was cancelled (AUT-4512). */
@Injectable()
export class CounterCancellationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly returns: SupplierReturnReceiptService,
  ) {}

  async decide(
    purchaseOrderItemId: string,
    decision: SalesPartCancelDecision,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction(async (tx) => {
      const line = await tx.purchaseOrderItem.findFirst({
        where: {
          id: purchaseOrderItemId,
          tenant_id: tenantId,
          purchase_order: { site_id: siteId },
        },
        select: { purchase_order_id: true },
      });
      // The decision below locks the line. Sending the order holds the header and then wants the line.
      if (line) {
        await lockPurchaseOrderForChange(tx, tenantId, line.purchase_order_id, [
          purchaseOrderItemId,
        ]);
      }
      const item = await tx.purchaseOrderItem.findFirst({
        where: {
          id: purchaseOrderItemId,
          tenant_id: tenantId,
          sales_order_id: { not: null },
          sales_cancel_decision: null,
          purchase_order: { site_id: siteId },
        },
        select: {
          id: true,
          quantity_received: true,
          catalog_item_id: true,
          purchase_order_id: true,
          sales_order_item: { select: { catalog_item_id: true } },
          sales_order: { select: { status: true } },
          purchase_order: {
            select: {
              id: true,
              status: true,
              sent_at: true,
              vendor_id: true,
              _count: { select: { items: true } },
            },
          },
        },
      });
      if (!item || !isAbandonedSupplierLine(item)) {
        throw new NotFoundException(
          'There is nothing to decide for this line.',
        );
      }
      // The decision first: it claims the line, a second request finds nothing to decide.
      await this.record(tx, tenantId, item.id, decision);
      if (decision !== SalesPartCancelDecision.CANCEL_ORDER) {
        await this.closeCancellation(tx, tenantId, item.id, decision);
        await this.returnArrived(tx, { tenantId, siteId }, decision, item);
        return;
      }
      if (item.quantity_received.gt(0)) {
        throw new ConflictException({
          code: 'SALES_PART_ALREADY_RECEIVED',
          message:
            'The part already arrived. Keep it in stock or return it to the vendor.',
        });
      }
      const order = item.purchase_order;
      // The supplier knows of it: two steps through the parts list, never a silent change.
      if (order.status !== PurchaseOrderStatus.DRAFT || order.sent_at) {
        throw new ConflictException({
          code: 'SALES_PART_CANCEL_REQUEST_NEEDED',
          message:
            'Already ordered. Request the cancellation from the parts list.',
        });
      }
      if (order._count.items > 1) {
        await executeDeleteItemFromPurchaseOrder(
          tx,
          order.id,
          item.id,
          tenantId,
          siteId,
        );
        return;
      }
      await executeRemovePurchaseOrder(tx, order.id, tenantId, siteId);
    });
  }

  /** Already here: hold the goods and list them in a return (AUT-3298); later ones follow at receipt. */
  private async returnArrived(
    tx: Prisma.TransactionClient,
    scope: { tenantId: string; siteId: string },
    decision: SalesPartCancelDecision,
    item: {
      id: string;
      quantity_received: Prisma.Decimal;
      purchase_order_id: string;
      purchase_order: { vendor_id: string };
    },
  ): Promise<void> {
    if (
      decision !== SalesPartCancelDecision.RETURN_TO_VENDOR ||
      !item.quantity_received.gt(0)
    ) {
      return;
    }
    await this.returns.sendBack(
      tx,
      {
        ...scope,
        vendorId: item.purchase_order.vendor_id,
        orderId: item.purchase_order_id,
      },
      { itemId: item.id, quantity: item.quantity_received },
    );
  }

  /** The parts list must not ask again, or cancel with the supplier what the clerk keeps (AUT-4593). */
  private async closeCancellation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    decision: SalesPartCancelDecision,
  ): Promise<void> {
    await tx.partCancellation.updateMany({
      where: {
        tenant_id: tenantId,
        purchase_order_item_id: itemId,
        status: PartCancellationStatus.OPEN,
      },
      data: {
        status:
          decision === SalesPartCancelDecision.KEEP_STOCK
            ? PartCancellationStatus.KEEP_STOCK
            : PartCancellationStatus.RETURN_AFTER_ARRIVAL,
      },
    });
  }

  private async record(
    tx: Prisma.TransactionClient,
    tenantId: string,
    itemId: string,
    decision: SalesPartCancelDecision,
  ): Promise<void> {
    const claimed = await tx.purchaseOrderItem.updateMany({
      where: {
        id: itemId,
        tenant_id: tenantId,
        sales_cancel_decision: null,
      },
      data: {
        sales_cancel_decision: decision,
        sales_cancel_decided_at: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new NotFoundException('There is nothing to decide for this line.');
    }
  }
}
