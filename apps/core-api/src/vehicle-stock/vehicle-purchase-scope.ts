import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';

/** The filter for one vehicle purchase of the caller's tenant at a site they may work at. */
export async function vehiclePurchaseScope(
  tenantContext: TenantContextService,
  siteContext: SiteContextService,
  id: string,
) {
  const [tenantId, siteIds] = await Promise.all([
    tenantContext.getTenantId(),
    siteContext.listAuthorizedSiteIds(),
  ]);
  return {
    tenantId,
    where: { id, tenant_id: tenantId, site_id: { in: siteIds } },
  };
}
