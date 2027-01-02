import { ForbiddenException } from '@nestjs/common';
import type { LegacyRole } from '../permissions/operation-types.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/** ADR-0040 amendment (AUT-1328): owners, admins and accounting run the bank reconciliation. */
export const BANK_RECONCILIATION_ROLES: LegacyRole[] = [
  'OWNER',
  'ADMIN',
  'ACCOUNTING',
];

export function assertBankReconciliationRole(
  tenantContext: TenantContextService,
): void {
  const user = tenantContext.getAuthenticatedUser() as
    { role?: string } | undefined;
  if (
    (!user?.role ||
      !BANK_RECONCILIATION_ROLES.includes(user.role as LegacyRole)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException('Bank reconciliation access is required.');
  }
}
