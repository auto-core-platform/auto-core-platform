import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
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

  it('refuses to open a session when a stale ADMIN identity belongs to a current TECH membership', async () => {
    findFirst.mockResolvedValue({ role: 'TECH', demo_access_expires_at: null });
    await expect(authorization.assertTenantAccess(user)).rejects.toThrow(
      ForbiddenException,
    );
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
