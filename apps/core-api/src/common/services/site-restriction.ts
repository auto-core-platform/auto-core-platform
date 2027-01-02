import { ForbiddenException } from '@nestjs/common';
import { TenantContextStorage } from './tenant-context.storage.js';

/**
 * AUT-4917: a request that only site assignments open and that works on a site outside them is refused with
 * the permission 403, not with "select a site".
 */
export function assertSiteUnrestricted(): void {
  if (TenantContextStorage.isSiteRestricted()) {
    throw new ForbiddenException({
      code: 'FORBIDDEN_PERMISSION',
      message: 'Access denied.',
    });
  }
}
