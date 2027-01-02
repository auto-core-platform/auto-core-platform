import { describe, expect, it } from 'vitest';
import { HttpException } from '@nestjs/common';
import {
  MCP_MAX_SESSIONS_PER_TENANT,
  MCP_MAX_SESSIONS_PER_USER,
  MCP_SESSION_LIMIT_CODE,
  assertMcpSessionQuota,
} from './mcp-session-quota.js';

const sessions = (userId: string, tenantId: string, count: number) =>
  Array.from({ length: count }, () => ({
    ownerUserId: userId,
    ownerTenantId: tenantId,
  }));

describe('assertMcpSessionQuota', () => {
  it('rejects the 6th session of one user with 429 and a code; other users still open sessions', () => {
    const open = sessions('u1', 't1', MCP_MAX_SESSIONS_PER_USER);
    let error: unknown;
    try {
      assertMcpSessionQuota(open, 'u1', 't1');
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).getResponse()).toMatchObject({
      code: MCP_SESSION_LIMIT_CODE,
    });
    expect(() => assertMcpSessionQuota(open, 'u2', 't1')).not.toThrow();
  });

  it('allows the 5th session of a user', () => {
    expect(() =>
      assertMcpSessionQuota(
        sessions('u1', 't1', MCP_MAX_SESSIONS_PER_USER - 1),
        'u1',
        't1',
      ),
    ).not.toThrow();
  });

  it('caps a tenant, but not other tenants', () => {
    const open = Array.from(
      { length: MCP_MAX_SESSIONS_PER_TENANT },
      (_, i) => ({
        ownerUserId: `u${i}`,
        ownerTenantId: 't1',
      }),
    );
    expect(() => assertMcpSessionQuota(open, 'new', 't1')).toThrow(
      HttpException,
    );
    expect(() => assertMcpSessionQuota(open, 'new', 't2')).not.toThrow();
  });
});
