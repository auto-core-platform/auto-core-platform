import { describe, expect, it } from '@jest/globals';
import type { ExecutionContext } from '@nestjs/common';
import { HttpException } from '@nestjs/common';
import { TenantContextWriteGuard } from './tenant-context-write.guard.js';

function contextFor(
  method: string,
  user: Record<string, unknown> | undefined,
  headers: Record<string, string | string[]> = {},
  originalUrl = '/api/customers',
): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ method, user, headers, originalUrl }) }),
  } as unknown as ExecutionContext;
}

const member = { userId: 'u1', tenantId: 'tenant-a', role: 'ADMIN' };

describe('TenantContextWriteGuard (AUT-3220)', () => {
  const guard = new TenantContextWriteGuard();

  it('rejects a write that shows another tenant than the active one with TENANT_CONTEXT_MISMATCH (412)', () => {
    let thrown: unknown;
    try {
      guard.canActivate(
        contextFor('POST', member, { 'x-acp-tenant-id': 'tenant-b' }),
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(HttpException);
    const error = thrown as HttpException;
    expect(error.getStatus()).toBe(412);
    expect(error.getResponse()).toMatchObject({
      code: 'TENANT_CONTEXT_MISMATCH',
      activeTenantId: 'tenant-a',
    });
  });

  it.each(['POST', 'PATCH', 'PUT', 'DELETE'])(
    'checks %s requests',
    (method) => {
      expect(() =>
        guard.canActivate(
          contextFor(method, member, { 'x-acp-tenant-id': 'tenant-b' }),
        ),
      ).toThrow(HttpException);
    },
  );

  it('lets a write through when the shown tenant is the active one', () => {
    expect(
      guard.canActivate(
        contextFor('POST', member, { 'x-acp-tenant-id': 'tenant-a' }),
      ),
    ).toBe(true);
  });

  it('leaves callers without the header unchanged (public API, MCP, scanner)', () => {
    expect(guard.canActivate(contextFor('POST', member))).toBe(true);
  });

  it('never checks session routes, so a stale page can switch tenant back', () => {
    expect(
      guard.canActivate(
        contextFor(
          'POST',
          member,
          { 'x-acp-tenant-id': 'tenant-b' },
          '/api/auth/switch-tenant',
        ),
      ),
    ).toBe(true);
  });

  it.each(['GET', 'HEAD'])(
    'refuses a %s that shows another tenant (AUT-3221)',
    (method) => {
      expect(() =>
        guard.canActivate(
          contextFor(method, member, { 'x-acp-tenant-id': 'tenant-b' }),
        ),
      ).toThrow(HttpException);
    },
  );

  it('lets a stale page read the session routes', () => {
    expect(
      guard.canActivate(
        contextFor(
          'GET',
          member,
          { 'x-acp-tenant-id': 'tenant-b' },
          '/api/auth/me',
        ),
      ),
    ).toBe(true);
  });

  it('ignores API-key principals and unauthenticated requests', () => {
    expect(
      guard.canActivate(
        contextFor(
          'POST',
          { ...member, apiKeyId: 'key-1' },
          { 'x-acp-tenant-id': 'tenant-b' },
        ),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        contextFor('POST', undefined, { 'x-acp-tenant-id': 'tenant-b' }),
      ),
    ).toBe(true);
  });
});
