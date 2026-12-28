import { Inject, Injectable } from '@nestjs/common';
import { CostBearer, InvoiceStatus, WorkshopOrderStatus } from '@prisma/client';
import {
  bindStatusUpdateMany,
  guardedStatusUpdate,
} from '../common/utils/status-transition.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { workshopOrderNotOnlyInternalWork } from '../common/errors/invoice-state-errors.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertSplitInvoicingAllowedFor } from '../workshop/workshop-cost-bearer.helpers.js';
import { appendWorkshopOrderStatusChangedDomainEvent } from '../workshop/workshop-domain-event.helpers.js';
import { extendEstimateRetentionForInvoicedOrder } from '../workshop/workshop-estimate-retention.helpers.js';
import { invoicesOfCurrentRound } from './invoice-billing-rounds.helpers.js';
import {
  assertOrderInvoiceable,
  loadAndLockWorkshopOrderForInvoice,
} from './invoice-creation.helpers.js';
import { hasOnlyInternalWork } from './invoice-split-creation.helpers.js';
import type { InternalOrderCloseDto } from './dto/internal-order-close.dto.js';
import { loadLineTaxContext } from './line-tax-rate.js';

/**
 * AUT-3911: an order with nothing but internal work gets no invoice. It is closed as billed, so it leaves
 * the billing queue and is locked like any invoiced order.
 */
@Injectable()
export class InternalOrderCloseService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(DomainEventStoreService)
    private readonly domainEventStore: DomainEventStoreService,
  ) {}

  async close(orderId: string): Promise<InternalOrderCloseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return this.prisma.$transaction(async (tx) => {
      const order = await loadAndLockWorkshopOrderForInvoice(
        tx,
        tenantId,
        siteId,
        orderId,
      );
      // With split invoicing off a draft bills internal lines to the customer: nothing to close unbilled.
      await assertSplitInvoicingAllowedFor(tx, tenantId, [CostBearer.INTERNAL]);
      const orderSiteId = assertOrderInvoiceable(order, {
        splitInvoicing: true,
      });
      const openInvoice = invoicesOfCurrentRound(order).some(
        (invoice) => invoice.status !== InvoiceStatus.CANCELLED,
      );
      const onlyInternal =
        !openInvoice &&
        (await hasOnlyInternalWork(tx, {
          order,
          tenantId,
          orderSiteId,
          shopSupplies: null,
          tax: await loadLineTaxContext(tx, tenantId, orderSiteId),
        }));
      if (!onlyInternal) throw workshopOrderNotOnlyInternalWork();
      await guardedStatusUpdate(bindStatusUpdateMany(tx.workshopOrder), {
        id: orderId,
        tenantId,
        from: WorkshopOrderStatus.COMPLETED,
        to: WorkshopOrderStatus.INVOICED,
        conflictMessage: 'Workshop order is no longer COMPLETED',
      });
      await appendWorkshopOrderStatusChangedDomainEvent(
        tx,
        this.domainEventStore,
        {
          tenantId,
          siteId: orderSiteId,
          orderId,
          fromStatus: WorkshopOrderStatus.COMPLETED,
          toStatus: WorkshopOrderStatus.INVOICED,
        },
      );
      await extendEstimateRetentionForInvoicedOrder(tx, tenantId, orderId);
      return { orderId, status: 'INVOICED' as const };
    });
  }
}
