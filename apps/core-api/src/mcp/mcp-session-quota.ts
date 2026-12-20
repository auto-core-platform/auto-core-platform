import { HttpException, HttpStatus } from '@nestjs/common';

/** AUT-2753: no single user or tenant may fill the instance-wide session pool. */
export const MCP_MAX_SESSIONS_PER_USER = 5;
export const MCP_MAX_SESSIONS_PER_TENANT = 25;

export const MCP_SESSION_LIMIT_CODE = 'MCP_SESSION_LIMIT_REACHED';

type SessionOwner = { ownerUserId: string; ownerTenantId: string };

/** Throws 429 when opening one more session would exceed the per-user or per-tenant cap. */
export function assertMcpSessionQuota(
  sessions: Iterable<SessionOwner>,
  userId: string,
  tenantId: string,
): void {
  let perUser = 0;
  let perTenant = 0;
  for (const session of sessions) {
    if (session.ownerTenantId !== tenantId) {
      continue;
    }
    perTenant += 1;
    if (session.ownerUserId === userId) {
      perUser += 1;
    }
  }
  if (
    perUser >= MCP_MAX_SESSIONS_PER_USER ||
    perTenant >= MCP_MAX_SESSIONS_PER_TENANT
  ) {
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        code: MCP_SESSION_LIMIT_CODE,
        message: 'Too many MCP sessions',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
