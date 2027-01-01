import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { forbiddenPermission } from './forbidden-permission.js';
import { isDemoMutationAllowed } from '../landing-demo-access/demo-role-restrictions.js';
import type { OperationEntry } from './operation-types.js';

/** Session routes a member without a role keeps; protected routes are decided by PermissionGuard. */
function isOpenWithoutRole(operation: OperationEntry | undefined): boolean {
  return operation?.kind === 'session' ? operation.withoutRole === true : true;
}

export const DEMO_ACTION_FORBIDDEN_CODE = 'DEMO_ACTION_FORBIDDEN';

/**
 * Applies the session restrictions that hold also where no PermissionGuard runs. A member without any role
 * (an empty role string) reaches only the own-session and context routes flagged `withoutRole`.
 */
export function assertLegacySessionAccess(
  role: string | undefined,
  request: Pick<Request, 'method' | 'path' | 'url' | 'originalUrl'>,
  hasMechanicRouteAuthorization: () => boolean,
  operation: () => OperationEntry | undefined,
): void {
  if (role === '' && !isOpenWithoutRole(operation())) {
    throw forbiddenPermission();
  }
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
    throw forbiddenPermission();
  }
}
