import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { SiteContextService } from '../site/site-context.service.js';

/**
 * Which sites' invoices the caller may read (ADR-0022). Holders of `invoice.read.all_sites` (a permission,
 * never a role name) read the whole tenant; everyone else only the sites with an active membership.
 */
@Injectable()
export class InvoiceReadScopeService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly permissions: PermissionResolver,
  ) {}

  /** Site condition to AND into every invoice read; empty for the named cross-site read. */
  async siteWhere(): Promise<Prisma.InvoiceWhereInput> {
    const acrossSites = await callerHoldsPermission(
      this.tenantContext,
      this.permissions,
      'invoice.read.all_sites',
    );
    if (acrossSites) {
      return {};
    }
    return { site_id: { in: await this.siteContext.listAuthorizedSiteIds() } };
  }
}
