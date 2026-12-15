import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';

export const MECHANIC_ROUTE_FORBIDDEN_CODE = 'MECHANIC_ROUTE_FORBIDDEN';
export const DEMO_ACTION_FORBIDDEN_CODE = 'DEMO_ACTION_FORBIDDEN';

/** Applies the legacy session restrictions while backend routes move to PermissionGuard. */
export function assertLegacySessionAccess(
  role: string | undefined,
  request: Pick<Request, 'method' | 'path' | 'url' | 'originalUrl'>,
  hasMechanicRouteAuthorization: () => boolean,
): void {
  if (role === 'DEMO') {
    const path =
      request.path ??
      request.url?.split('?')[0] ??
      request.originalUrl?.split('?')[0] ??
      '';
    if (!isDemoMutationAllowed(request.method, path)) {
      throw new ForbiddenException({
        code: DEMO_ACTION_FORBIDDEN_CODE,
        message: 'Action not available.',
      });
    }
  }
  if (role === 'TECH' && !hasMechanicRouteAuthorization()) {
    throw new ForbiddenException({
      code: MECHANIC_ROUTE_FORBIDDEN_CODE,
      message: 'Access denied.',
    });
  }
}
