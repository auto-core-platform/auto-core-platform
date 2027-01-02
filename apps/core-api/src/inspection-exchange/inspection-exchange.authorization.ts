import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { inspectionImportForbidden } from './inspection-exchange.errors.js';

const IMPORT_ROLES = new Set(['OWNER', 'ADMIN', 'SALES']);

export function assertInspectionImportWriteAccess(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role;
  if (!role || !IMPORT_ROLES.has(role)) {
    throw inspectionImportForbidden();
  }
}

export async function assertInspectionImportReadAccess(
  tenantContext: TenantContextService,
  permissionResolver?: PermissionResolver,
): Promise<void> {
  if (
    !(await callerHoldsPermission(
      tenantContext,
      permissionResolver,
      'inspection.exchange.read',
    ))
  ) {
    throw inspectionImportForbidden();
  }
}
