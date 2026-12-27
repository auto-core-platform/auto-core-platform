import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { VehicleOldPayerController } from './vehicle-old-payer.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  list: { method: 'GET', path: '/api/vehicle-old-payers' },
  end: { method: 'POST', path: '/api/vehicle-old-payers/end' },
} as const;

function canActivate(
  role: string,
  handler: keyof typeof HANDLERS,
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    ...HANDLERS[handler],
  };
  const context = {
    getClass: () => VehicleOldPayerController,
    getHandler: () => VehicleOldPayerController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehicleOldPayerController permissions (AUT-4697)', () => {
  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'lets %s list and end old payers',
    async (role) => {
      await expect(canActivate(role, 'list')).resolves.toBe(true);
      await expect(canActivate(role, 'end')).resolves.toBe(true);
    },
  );

  it('lets DEMO list old payers', async () => {
    await expect(canActivate('DEMO', 'list')).resolves.toBe(true);
  });

  it.each(['TECH', 'ACCOUNTING'])(
    'answers %s with 403 on listing old payers',
    async (role) => {
      await expect(canActivate(role, 'list')).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])(
    'answers %s with 403 on ending old payers',
    async (role) => {
      await expect(canActivate(role, 'end')).rejects.toThrow(
        ForbiddenException,
      );
    },
  );
});
