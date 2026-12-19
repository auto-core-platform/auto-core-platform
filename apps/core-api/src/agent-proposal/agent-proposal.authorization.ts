import { Injectable } from '@nestjs/common';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

export const SUPERVISOR_ROLES = new Set(['OWNER', 'ADMIN', 'ADVISOR']);

export function assertSupervisorAccess(
  tenantContext: TenantContextService,
): void {
  const user = tenantContext.getAuthenticatedUser();
  if (!user || !user.tenantId) {
    throw forbiddenPermission();
  }

  const role = 'role' in user ? user.role : undefined;
  if (!role || !SUPERVISOR_ROLES.has(role)) {
    throw forbiddenPermission();
  }
}

@Injectable()
export class AgentProposalAuthorization {
  constructor(private readonly tenantContext: TenantContextService) {}

  assertSupervisor(): void {
    assertSupervisorAccess(this.tenantContext);
  }
}
