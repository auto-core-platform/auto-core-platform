import { Injectable, NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import {
  RECEIPT_INCLUDE,
  type ReceiptWithEvidence,
} from './supplier-e-invoice.view.js';

/** Which received e-invoices the caller may see: those of the companies of the own sites. */
@Injectable()
export class SupplierEInvoiceAccess {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** A receipt of another tenant or company does not exist for the caller. */
  async requireReceipt(id: string): Promise<ReceiptWithEvidence> {
    const tenantId = await this.tenantContext.getTenantId();
    const receipt = await this.prisma.supplierEInvoiceReceipt.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        legal_entity_id: { in: await this.authorizedCompanyIds(tenantId) },
      },
      include: RECEIPT_INCLUDE,
    });
    if (!receipt) throw new NotFoundException('Supplier e-invoice not found');
    return receipt;
  }

  async authorizedCompanyIds(tenantId: string): Promise<string[]> {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, id: { in: siteIds } },
      select: { legal_entity_id: true },
    });
    return [...new Set(sites.map((site) => site.legal_entity_id))];
  }
}
