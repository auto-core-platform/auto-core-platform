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
import { isSessionRoute, READ_METHODS } from './tenant-context-write.guard.js';

/** Request header naming the active site the page showed when the user acted (S32). */
export const SITE_CONTEXT_HEADER = 'x-acp-site-id';

const SITE_RECOVERY_PREFIXES = [
  '/api/me/sites',
  '/api/me/site-setup',
  '/api/me/active-site',
] as const;

function isSiteRecoveryRoute(request: {
  originalUrl?: string;
  url?: string;
}): boolean {
  const path = (request.originalUrl ?? request.url ?? '')
    .split(/[?#]/, 1)[0]
    ?.replace(/\\/g, '/')
    .toLowerCase();
  if (!path) {
    return false;
  }
  return SITE_RECOVERY_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

/**
 * S32: mirrors TenantContextWriteGuard for the shared active site on the user record.
 * Callers that do not send `x-acp-site-id` (public API keys, MCP, scanner, legacy clients) are unchanged.
 */
@Injectable()
export class SiteContextWriteGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }
    const request = context
      .switchToHttp()
      .getRequest<Request & { user?: AuthenticatedUser }>();
    const { user } = request;
    if (
      !user?.tenantId ||
      isApiKeyPrincipal(user) ||
      isSessionRoute(request) ||
      isSiteRecoveryRoute(request)
    ) {
      return true;
    }
    const presented = request.headers[SITE_CONTEXT_HEADER];
    const shownSiteId = (
      Array.isArray(presented) ? presented[0] : presented
    )?.trim();
    const activeSiteId: string | null =
      'activeSiteId' in user ? (user.activeSiteId ?? null) : null;
    if (!shownSiteId || shownSiteId === activeSiteId) {
      return true;
    }
    throw new HttpException(
      {
        statusCode: HttpStatus.PRECONDITION_FAILED,
        code: 'SITE_CONTEXT_MISMATCH',
        message: READ_METHODS.has(request.method.toUpperCase())
          ? 'You now work at another site.'
          : 'You now work at another site. Nothing was saved.',
        activeSiteId,
      },
      HttpStatus.PRECONDITION_FAILED,
    );
  }
}
