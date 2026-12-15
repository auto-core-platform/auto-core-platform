import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionId } from './permission-catalogue.js';
import {
  legacyAccessOfRole,
  type PermissionResolver,
} from './permission-resolver.js';

/**
 * Whether the caller holds `customer.read` (ADR-0014 §8.2: customer PII needs it, a role name is not enough
 * because custom roles exist). Responses that embed customer data project through this flag. No resolver or no
 * resolvable membership means no access.
 */
export function canReadCustomerData(
  tenantContext: TenantContextService,
  permissionResolver: PermissionResolver | undefined,
): Promise<boolean> {
  return callerHoldsPermission(
    tenantContext,
    permissionResolver,
    'customer.read',
  );
}

/** Whether the caller's effective, tenant-scoped access holds `permission` (custom roles included). */
export async function callerHoldsPermission(
  tenantContext: TenantContextService,
  permissionResolver: PermissionResolver | undefined,
  permission: PermissionId,
): Promise<boolean> {
  const authUser = tenantContext.getAuthenticatedUser();
  if (!authUser) return false;
  const access =
    permissionResolver && authUser.userId
      ? await permissionResolver.resolve(authUser, {
          userId: authUser.userId,
          tenantId: await tenantContext.getTenantId(),
        })
      : legacyAccessOfRole(authUser.role);
  return access?.permissions.has(permission) ?? false;
}
