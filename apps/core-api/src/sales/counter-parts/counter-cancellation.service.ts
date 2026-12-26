import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PartCancelWish,
  SalesPartCancelDecision,
  type Prisma,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { loadLines } from '../../purchase/cancellation/part-cancellation.loader.js';
import { writeCancellation } from '../../purchase/cancellation/part-cancellation.record.js';
import { wasSent } from '../../purchase/cancellation/part-cancellation.rules.js';
import {
  executeDeleteItemFromPurchaseOrder,
  executeRemovePurchaseOrder,
} from '../../purchase/purchase-order-mutation.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';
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
  ) {}

  async decide(
    purchaseOrderItemId: string,
    decision: SalesPartCancelDecision,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction(async (tx) => {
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
          quantity: true,
          quantity_received: true,
          catalog_item_id: true,
          sales_order_item: { select: { catalog_item_id: true } },
          sales_order: { select: { status: true } },
          purchase_order: {
            select: {
              id: true,
              status: true,
              sent_at: true,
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
      if (decision !== SalesPartCancelDecision.CANCEL_ORDER) return;
      if (item.quantity_received.gte(item.quantity)) {
        throw new ConflictException({
          code: 'SALES_PART_ALREADY_RECEIVED',
          message:
            'The part already arrived. Keep it in stock or return it to the vendor.',
        });
      }
      const order = item.purchase_order;
      // AUT-4593: a sent line stays expected until the supplier agreed; the parts department asks.
      if (wasSent(order)) {
        await this.wishCancellation(tx, tenantId, siteId, item.id);
        return;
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

  private async wishCancellation(
    tx: Prisma.TransactionClient,
    tenantId: string,
    siteId: string,
    itemId: string,
  ): Promise<void> {
    const [line] = await loadLines(tx, { tenantId, siteId }, [itemId]);
    await writeCancellation(tx, tenantId, line, {
      wish: PartCancelWish.CANCEL,
      closed_at: null,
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
