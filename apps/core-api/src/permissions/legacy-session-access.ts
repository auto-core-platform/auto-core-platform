import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';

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
      throw new ForbiddenException('Demo accounts cannot perform this action.');
    }
  }
  if (role === 'TECH' && !hasMechanicRouteAuthorization()) {
    throw new ForbiddenException(
      'Mechanic-mode sessions may only access endpoints marked @MechanicAccessible().',
    );
  }
}
