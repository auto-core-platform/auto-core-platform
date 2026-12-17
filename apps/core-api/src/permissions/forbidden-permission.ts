import { ForbiddenException } from '@nestjs/common';

export const FORBIDDEN_PERMISSION_CODE = 'FORBIDDEN_PERMISSION';

/** One 403 for REST and MCP: stable code, no decorator, role or permission names (the client translates the code). */
export function forbiddenPermission(): ForbiddenException {
  return new ForbiddenException({
    code: FORBIDDEN_PERMISSION_CODE,
    message: 'Access denied.',
  });
}
