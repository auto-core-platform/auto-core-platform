import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { EmployeeController } from './employee.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  findAll: { method: 'GET', path: '/api/employees' },
  findOne: { method: 'GET', path: '/api/employees/e1' },
  openOrders: { method: 'GET', path: '/api/employees/e1/open-orders' },
  create: { method: 'POST', path: '/api/employees' },
  update: { method: 'PATCH', path: '/api/employees/e1' },
  remove: { method: 'DELETE', path: '/api/employees/e1' },
} as const;

type HandlerName = keyof typeof HANDLERS;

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
    getClass: () => EmployeeController,
    getHandler: () => EmployeeController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];

describe('EmployeeController permissions (AUT-1389)', () => {
  it('registers the PermissionGuard on every employee route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('EmployeeController.'),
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

  it.each(['OWNER', 'ADMIN'])(
    'still allows %s on every employee route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );

  it.each(['findAll', 'findOne'] as const)(
    'lets SALES call %s (AUT-3057)',
    async (name) => {
      await expect(canActivate('SALES', name)).resolves.toBe(true);
    },
  );

  it.each(['openOrders', 'create', 'update', 'remove'] as const)(
    'denies SALES on %s with 403 (AUT-3057)',
    async (name) => {
      await expect(canActivate('SALES', name)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(HANDLER_NAMES)('denies TECH on %s with 403', async (name) => {
    await expect(canActivate('TECH', name)).rejects.toThrow(ForbiddenException);
  });

  it('lets DEMO read but not write', async () => {
    await expect(canActivate('DEMO', 'findAll')).resolves.toBe(true);
    await expect(canActivate('DEMO', 'findOne')).resolves.toBe(true);
    await expect(canActivate('DEMO', 'openOrders')).resolves.toBe(true);
    for (const name of ['create', 'update', 'remove'] as const) {
      await expect(canActivate('DEMO', name)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});
