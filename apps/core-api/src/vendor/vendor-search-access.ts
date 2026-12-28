import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { callerHoldsPermission } from '../permissions/customer-read-access.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { VENDOR_BANK_PERMISSION } from './vendor-bank-mask.interceptor.js';
import type { VendorSearchOptions } from './vendor-search.js';

/** IBAN is searchable only for members who may see it; without a resolvable member it is not. */
export async function vendorSearchOptions(
  tenantContext: TenantContextService | undefined,
  permissions: PermissionResolver | undefined,
): Promise<VendorSearchOptions> {
  return {
    iban: tenantContext
      ? await callerHoldsPermission(
          tenantContext,
          permissions,
          VENDOR_BANK_PERMISSION,
        )
      : false,
  };
}
