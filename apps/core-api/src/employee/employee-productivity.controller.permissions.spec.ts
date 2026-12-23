import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { EmployeeProductivityController } from './employee-productivity.controller.js';

type Handler = (...args: never[]) => unknown;

function canActivate(role: string, handler: 'get' | 'set'): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: handler === 'get' ? 'GET' : 'PUT',
    path: '/api/employees/e1/productivity',
  };
  const context = {
    getClass: () => EmployeeProductivityController,
    getHandler: () =>
      EmployeeProductivityController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('EmployeeProductivityController permissions (AUT-3943)', () => {
  it.each(['TECH', 'ACCOUNTING'])(
    'denies %s read and write with 403',
    async (role) => {
      await expect(canActivate(role, 'get')).rejects.toThrow(
        ForbiddenException,
      );
      await expect(canActivate(role, 'set')).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s to read and write',
    async (role) => {
      await expect(canActivate(role, 'get')).resolves.toBe(true);
      await expect(canActivate(role, 'set')).resolves.toBe(true);
    },
  );

  it('lets DEMO read but not write', async () => {
    await expect(canActivate('DEMO', 'get')).resolves.toBe(true);
    await expect(canActivate('DEMO', 'set')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
