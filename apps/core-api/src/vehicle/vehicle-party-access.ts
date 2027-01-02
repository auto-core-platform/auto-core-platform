import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { VEHICLE_PARTY_RULE_CODES } from './vehicle-party.rules.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

const PARTY_WRITE_ROLES = new Set(['OWNER', 'ADMIN', 'SALES']);

export function assertPartyWriteAccess(
  tenantContext: Pick<TenantContextService, 'getAuthenticatedUser'>,
): void {
  const user = tenantContext.getAuthenticatedUser();
  if (
    (!user?.role || !PARTY_WRITE_ROLES.has(user.role)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException({
      code: VEHICLE_PARTY_RULE_CODES.WRITE_FORBIDDEN,
      message: 'Only OWNER, ADMIN, or SALES may modify vehicle parties.',
    });
  }
}
