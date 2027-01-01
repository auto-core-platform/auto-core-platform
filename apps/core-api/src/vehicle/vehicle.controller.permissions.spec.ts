import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { VehicleController } from './vehicle.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  cappedCount: { method: 'GET', path: '/api/vehicles/capped-count' },
  findAll: { method: 'GET', path: '/api/vehicles' },
  identityLookup: { method: 'GET', path: '/api/vehicles/identity-lookup' },
  create: { method: 'POST', path: '/api/vehicles' },
  resolveIdentity: {
    method: 'POST',
    path: '/api/vehicles/v1/resolve-identity',
  },
  listValuations: { method: 'GET', path: '/api/vehicles/v1/valuations' },
  createValuation: { method: 'POST', path: '/api/vehicles/v1/valuations' },
  findOne: { method: 'GET', path: '/api/vehicles/v1' },
  update: { method: 'PATCH', path: '/api/vehicles/v1' },
} as const;

type HandlerName = keyof typeof HANDLERS;
const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];

function canActivate(role: string, handler: HandlerName): Promise<boolean> {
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
    getClass: () => VehicleController,
    getHandler: () => VehicleController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehicleController permissions (AUT-1757)', () => {
  it('registers the PermissionGuard on every vehicle route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('VehicleController.'),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(HANDLER_NAMES)('denies ACCOUNTING on %s with 403', async (name) => {
    await expect(canActivate('ACCOUNTING', name)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO'])(
    'still allows %s on every vehicle route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
