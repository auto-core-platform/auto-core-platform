import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { VehicleLifecycleController } from './vehicle-lifecycle.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  decommission: { method: 'POST', path: '/api/vehicles/v1/decommission' },
  reactivate: { method: 'POST', path: '/api/vehicles/v1/reactivate' },
  deletionCheck: { method: 'GET', path: '/api/vehicles/v1/deletion-check' },
  remove: { method: 'DELETE', path: '/api/vehicles/v1' },
} as const;

const HANDLER_NAMES = Object.keys(HANDLERS) as (keyof typeof HANDLERS)[];

function canActivate(
  role: string,
  handler: keyof typeof HANDLERS,
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    ...HANDLERS[handler],
  };
  const context = {
    getClass: () => VehicleLifecycleController,
    getHandler: () => VehicleLifecycleController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehicleLifecycleController permissions (AUT-3642)', () => {
  it.each(['TECH', 'ACCOUNTING', 'DEMO'])(
    'denies %s on every lifecycle route with 403',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])('allows %s', async (role) => {
    for (const name of HANDLER_NAMES) {
      await expect(canActivate(role, name)).resolves.toBe(true);
    }
  });
});
