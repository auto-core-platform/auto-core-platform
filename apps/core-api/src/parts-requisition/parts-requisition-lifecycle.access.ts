import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';

export function assertBackOfficeAccess(
  tenantContext: TenantContextService,
): void {
  const user = tenantContext.getAuthenticatedUser();
  if (user?.role === 'TECH') {
    throw forbiddenPermission();
  }
}
