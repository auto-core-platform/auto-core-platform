import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopOrderPurpose } from '@prisma/client';
import { InvoicesService } from '../invoices/invoices.service.js';
import { loadShopSuppliesPreview } from '../invoices/shop-supplies-preview.helpers.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';

@Injectable()
export class WorkshopInvoiceService {
  constructor(
    @Inject(PrismaService) private prisma: PrismaService,
    @Inject(InvoicesService) private invoicesService: InvoicesService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** AUT-4048: amounts the invoice adds to the order's lines, for the checkout before a draft exists. */
  async getBillingPreview(orderId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    return {
      shop_supplies: await loadShopSuppliesPreview(
        this.prisma,
        tenantId,
        siteId,
        orderId,
      ),
    };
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
