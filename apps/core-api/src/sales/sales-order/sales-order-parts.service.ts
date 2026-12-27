import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { runWithExplicitSite } from '../../common/services/explicit-site.storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { InventoryService } from '../../inventory/inventory.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { assertPersistedSiteId } from '../../site/document-retarget.helpers.js';
import { SiteContextService } from '../../site/site-context.service.js';

export const SALES_ORDER_PARTS_PAGE_SIZE = 10;

/**
 * Part search of an existing order (AUT-3362): stock and bins come from the order's own site, the one its
 * invoice books from, not from the caller's active site. The site is read from the order, never from the client.
 */
@Injectable()
export class SalesOrderPartsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(InventoryService)
    private readonly inventory: InventoryService,
  ) {}

  async search(orderId: string, search?: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const authorizedSiteIds = await this.siteContext.listAuthorizedSiteIds();
    const order = await this.prisma.salesOrder.findFirst({
      where: {
        id: orderId,
        tenant_id: tenantId,
        site_id: { in: authorizedSiteIds },
      },
      select: { site_id: true },
    });
    if (!order) throw new NotFoundException('Sales order not found');
    const siteId = assertPersistedSiteId(
      order.site_id,
      'Sales order site ownership is required',
    );
    return runWithExplicitSite(siteId, () =>
      this.inventory.findAll({
        search,
        pageSize: SALES_ORDER_PARTS_PAGE_SIZE,
        withSuccessors: true,
      }),
    );
  }
}
