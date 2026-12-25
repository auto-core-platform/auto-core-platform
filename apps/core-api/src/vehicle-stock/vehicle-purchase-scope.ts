import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';

/**
 * Who is asking and at which sites. Each query writes the tenant and site filter itself, so the
 * tenant guard can read it there.
 */
export async function vehiclePurchaseScope(
  tenantContext: TenantContextService,
  siteContext: SiteContextService,
) {
  const [tenantId, siteIds] = await Promise.all([
    tenantContext.getTenantId(),
    siteContext.listAuthorizedSiteIds(),
  ]);
  return { tenantId, siteIds };
}
