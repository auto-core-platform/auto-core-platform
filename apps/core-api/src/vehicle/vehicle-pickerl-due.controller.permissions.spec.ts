import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { VehiclePickerlDueController } from './vehicle-pickerl-due.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  findPickerlDue: { method: 'GET', path: '/api/vehicles/pickerl-due' },
  exportPickerlDue: {
    method: 'GET',
    path: '/api/vehicles/pickerl-due/export',
  },
  findOpenPickerlWorkshopOrder: {
    method: 'GET',
    path: '/api/vehicles/veh-1/pickerl-open-order',
  },
  findPickerlContacts: {
    method: 'GET',
    path: '/api/vehicles/veh-1/pickerl-contacts',
  },
  recordPickerlContact: {
    method: 'POST',
    path: '/api/vehicles/veh-1/pickerl-contacts',
  },
  hidePickerlVehicle: {
    method: 'POST',
    path: '/api/vehicles/veh-1/pickerl-hide',
  },
  unhidePickerlVehicle: {
    method: 'DELETE',
    path: '/api/vehicles/veh-1/pickerl-hide',
  },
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
    getClass: () => VehiclePickerlDueController,
    getHandler: () => VehiclePickerlDueController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehiclePickerlDueController permissions (AUT-1805)', () => {
  it('registers the PermissionGuard on every pickerl route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('VehiclePickerlDueController.'),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on every pickerl route with 403',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every pickerl route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
