import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { MCP_TOOL_NAMES_WITH_WAVE2 } from './mcp-read-wave2-catalog.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { isMcpSupervisorRole, McpAuthorization } from './mcp.authorization.js';

describe('MCP delegated permissions', () => {
  const user = {
    userId: 'u1',
    email: 'a@example.com',
    tenantId: 't1',
    role: 'ADMIN',
  };
  const findFirst = jest.fn();
  const authorization = new McpAuthorization(
    new PermissionResolver({ tenantMember: { findFirst } } as never),
    { getAuthenticatedUser: () => ({ ...user }) } as TenantContextService,
  );

  it('opens a session for a current TECH membership but refuses its non-mechanic tools (AUT-2510)', async () => {
    findFirst.mockResolvedValue({ role: 'TECH', demo_access_expires_at: null });
    await expect(
      authorization.assertTenantAccess({ ...user }),
    ).resolves.toBeUndefined();
    await expect(
      authorization.assertToolForSession('whoami', 'u1', 't1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses a session when the member has no current membership', async () => {
    findFirst.mockResolvedValue(null);
    await expect(authorization.assertTenantAccess({ ...user })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('hides every tool but the mechanic tools from a TECH member and nothing from SALES', async () => {
    findFirst.mockResolvedValue({ role: 'TECH', demo_access_expires_at: null });
    const hidden = await authorization.hiddenToolNames('u1', 't1');
    expect(hidden.has('propose_mechanic_finding')).toBe(false);
    expect(hidden.has('list_workshop_tasks')).toBe(false);
    expect(hidden.has('list_workshop_orders')).toBe(true);
    expect(hidden.has('whoami')).toBe(true);
    expect(hidden.size).toBe(MCP_TOOL_NAMES_WITH_WAVE2.length - 2);
    findFirst.mockResolvedValue({
      role: 'SALES',
      demo_access_expires_at: null,
    });
    expect((await authorization.hiddenToolNames('u1', 't1')).size).toBe(0);
  });

  it('hides every tool when the member has no current access', async () => {
    findFirst.mockResolvedValue(null);
    const hidden = await authorization.hiddenToolNames('u1', 't1');
    expect(hidden.size).toBe(MCP_TOOL_NAMES_WITH_WAVE2.length);
  });

  it('checks the current permission on every call in the same MCP session', async () => {
    findFirst.mockResolvedValueOnce({
      role: 'ADMIN',
      demo_access_expires_at: null,
    });
    await expect(
      authorization.assertToolForSession('list_audit_events', 'u1', 't1'),
    ).resolves.toBeUndefined();
    findFirst.mockResolvedValueOnce({
      role: 'SALES',
      demo_access_expires_at: null,
    });
    await expect(
      authorization.assertToolForSession('list_audit_events', 'u1', 't1'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses delegation across tenants even for a tenant administrator', async () => {
    findFirst.mockResolvedValue({
      role: 'ADMIN',
      demo_access_expires_at: null,
    });
    await expect(
      authorization.assertToolForSession('whoami', 'u1', 'other-tenant'),
    ).rejects.toThrow(ForbiddenException);
  });
});

describe('isMcpSupervisorRole', () => {
  it('allows only the tenant owner and admin', () => {
    expect(isMcpSupervisorRole('OWNER')).toBe(true);
    expect(isMcpSupervisorRole('ADMIN')).toBe(true);
  });

  it('refuses sales, technician, unknown, and missing roles', () => {
    expect(isMcpSupervisorRole('SALES')).toBe(false);
    expect(isMcpSupervisorRole('TECH')).toBe(false);
    expect(isMcpSupervisorRole('ADVISOR')).toBe(false);
    expect(isMcpSupervisorRole(undefined)).toBe(false);
    expect(isMcpSupervisorRole(null)).toBe(false);
  });
});
