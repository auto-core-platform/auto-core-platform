import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopOrderPurpose } from '@prisma/client';
import { InvoicesService } from '../invoices/invoices.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { executeStartSupplementaryBilling } from './workshop-order-rebilling.helpers.js';

@Injectable()
export class WorkshopInvoiceService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(InvoicesService) private invoicesService: InvoicesService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    @Inject(DomainEventStoreService)
    private readonly domainEventStore: DomainEventStoreService,
  ) {}

  /** AUT-4049: reopens an invoiced order for an additional invoice. */
  async startSupplementaryBilling(orderId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return this.prisma.$transaction((tx) =>
      executeStartSupplementaryBilling(tx, this.domainEventStore, {
        tenantId,
        orderId,
        siteId,
      }),
    );
  }

  async createInvoiceFromOrder(orderId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const order = await this.prisma.workshopOrder.findFirst({
      where: { id: orderId, tenant_id: tenantId, site_id: siteId },
      select: { purpose: true },
    });
    if (order?.purpose === WorkshopOrderPurpose.STOCK_PREP) {
      throw new BadRequestException(
        'Stock-prep workshop orders cannot be invoiced to a customer',
      );
    }
    return this.invoicesService.createDraftInvoice(orderId);
  }
}
