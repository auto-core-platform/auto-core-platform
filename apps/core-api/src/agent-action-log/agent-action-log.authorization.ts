import { ForbiddenException, Injectable } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';

// The activity log stays with OWNER and ADMIN (AUT-2792). SALES decides proposals
// but does not read the audit trail. The MCP supervisor reads use MCP_SUPERVISOR_ROLES.
export const AGENT_ACTION_LOG_ROLES = ['OWNER', 'ADMIN'] as const;

@Injectable()
export class AgentActionLogAuthorization {
  constructor(private readonly tenantContext: TenantContextService) {}

  assertSupervisorOrAdmin(): void {
    const role = this.tenantContext.getAuthenticatedUser()?.role;
    if (
      !role ||
      !AGENT_ACTION_LOG_ROLES.includes(
        role as (typeof AGENT_ACTION_LOG_ROLES)[number],
      )
    ) {
      throw new ForbiddenException(
        'Tenant supervisor or admin access is required.',
      );
    }
  }

  assertOwnerAdmin(): void {
    this.assertSupervisorOrAdmin();
  }
}
