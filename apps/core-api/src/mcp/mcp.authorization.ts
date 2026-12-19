import { Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  isMcpToolAllowed,
  MCP_TECH_TOOL_PERMISSIONS,
  PermissionResolver,
  type EffectiveAccess,
} from '../permissions/permission-resolver.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';

/** Roles that may call the supervisor-only reads in MCP_SUPERVISOR_READ_TOOL_NAMES. */
export const MCP_SUPERVISOR_ROLES: readonly string[] = ['OWNER', 'ADMIN'];

export function isMcpSupervisorRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && MCP_SUPERVISOR_ROLES.includes(role);
}

function hasMcpTechTool(access: EffectiveAccess): boolean {
  return Object.keys(MCP_TECH_TOOL_PERMISSIONS).some((tool) =>
    isMcpToolAllowed(tool, access),
  );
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
      throw forbiddenPermission();
    }
    // TECH has no whoami; it enters with the mechanic tools only (AUT-2510).
    if (!isMcpToolAllowed('whoami', access) && !hasMcpTechTool(access)) {
      throw forbiddenPermission();
    }
  }

  /** Names of the tools this session may not call: `tools/list` shows a TECH member only the allowed ones. */
  async hiddenToolNames(
    userId: string,
    tenantId: string,
  ): Promise<ReadonlySet<string>> {
    const user = this.tenantContext.getAuthenticatedUser();
    const access =
      user?.userId === userId && user.tenantId === tenantId
        ? await this.permissions.resolveUser(user)
        : null;
    // No access (stale membership, context mismatch): show nothing.
    if (!access) return new Set(MCP_TOOL_NAMES_WITH_WAVE2);
    if (access.role !== 'TECH') return new Set();
    return new Set(
      MCP_TOOL_NAMES_WITH_WAVE2.filter((t) => !isMcpToolAllowed(t, access)),
    );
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
      throw forbiddenPermission();
    }
  }

  forSession(userId: string, tenantId: string) {
    return (tool: string) => this.assertToolForSession(tool, userId, tenantId);
  }
}
