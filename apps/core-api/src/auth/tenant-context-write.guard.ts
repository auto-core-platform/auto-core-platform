import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  isApiKeyPrincipal,
  type AuthenticatedUser,
} from './types/authenticated-user.js';

/** Request header naming the tenant the page showed when the user acted (AUT-3220). */
export const TENANT_CONTEXT_HEADER = 'x-acp-tenant-id';

/** Session routes (tenant switch, scope handshake, logout) are how a stale page recovers, so they are never checked. */
export const SESSION_PATH_PREFIX = '/api/auth/';

export const READ_METHODS: ReadonlySet<string> = new Set([
  'GET',
  'HEAD',
  'OPTIONS',
]);

export function isSessionRoute(request: {
  originalUrl?: string;
  url?: string;
}): boolean {
  return (request.originalUrl ?? request.url ?? '').startsWith(
    SESSION_PATH_PREFIX,
  );
}

/**
 * AUT-3220: the active tenant lives on the user record, so it is shared by every tab and device. A write that
 * names the tenant its page showed is rejected when the user works in another tenant by now, so nothing lands
 * in the wrong tenant. AUT-3221: the same for reads, so a stale page never shows one tenant's data under the
 * other's name. Callers that do not send the header (public API keys, MCP, scanner) are unchanged.
 */
@Injectable()
export class TenantContextWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const { user } = request;
    if (!user?.tenantId || isApiKeyPrincipal(user) || isSessionRoute(request)) {
      return true;
    }
    const presented = request.headers[TENANT_CONTEXT_HEADER];
    const shownTenantId = (
      Array.isArray(presented) ? presented[0] : presented
    )?.trim();
    if (!shownTenantId || shownTenantId === user.tenantId) {
      return true;
    }
    throw new HttpException(
      {
        statusCode: HttpStatus.PRECONDITION_FAILED,
        code: 'TENANT_CONTEXT_MISMATCH',
        message: READ_METHODS.has(request.method.toUpperCase())
          ? 'You now work in another dealership.'
          : 'You now work in another dealership. Nothing was saved.',
        activeTenantId: user.tenantId,
      },
      HttpStatus.PRECONDITION_FAILED,
    );
  }
}
