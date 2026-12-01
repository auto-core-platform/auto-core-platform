import { ForbiddenException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  isMcpToolAllowed,
  PermissionResolver,
} from '../permissions/permission-resolver.js';

/** Roles that may call the supervisor-only reads in MCP_SUPERVISOR_READ_TOOL_NAMES. */
export const MCP_SUPERVISOR_ROLES: readonly string[] = ['OWNER', 'ADMIN'];

export function isMcpSupervisorRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && MCP_SUPERVISOR_ROLES.includes(role);
}

@Injectable()
export class McpAuthorization {
  constructor(
    private readonly permissions: PermissionResolver,
    private readonly tenantContext: TenantContextService,
  ) {}

  async assertTenantAccess(user: AuthenticatedUser): Promise<void> {
    const access = await this.permissions.resolveUser(user);
    if (!access) {
      throw new ForbiddenException('MCP requires an active tenant membership');
    }
    if (!isMcpToolAllowed('whoami', access)) {
      throw new ForbiddenException(
        'MCP is available to OWNER, ADMIN, and ADVISOR (SALES) roles only',
      );
    }
  }

  async assertToolForSession(
    tool: string,
    userId: string,
    tenantId: string,
  ): Promise<void> {
    const user = this.tenantContext.getAuthenticatedUser();
    const access =
      user?.userId === userId && user.tenantId === tenantId
        ? await this.permissions.resolveUser(user)
        : null;
    if (!isMcpToolAllowed(tool, access)) {
      throw new ForbiddenException('Missing permission for this MCP tool.');
    }
  }

  forSession(userId: string, tenantId: string) {
    return (tool: string) => this.assertToolForSession(tool, userId, tenantId);
  }
}
