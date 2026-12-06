import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';

type Handler = (...args: never[]) => unknown;

interface Case {
  handler: string;
  method: string;
  path: string;
  allowed: readonly string[];
}

const BACK_OFFICE = ['OWNER', 'ADMIN', 'SALES'];
const READ = [...BACK_OFFICE, 'DEMO', 'ACCOUNTING'];

const CASES: readonly Case[] = [
  {
    handler: 'create',
    method: 'POST',
    path: '/api/workshop/orders',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
  {
    handler: 'cappedCount',
    method: 'GET',
    path: '/api/workshop/orders/capped-count',
    allowed: READ,
  },
  {
    handler: 'findAll',
    method: 'GET',
    path: '/api/workshop/orders',
    allowed: READ,
  },
  {
    handler: 'findOne',
    method: 'GET',
    path: '/api/workshop/orders/o-1',
    allowed: READ,
  },
  {
    handler: 'updateOrder',
    method: 'PATCH',
    path: '/api/workshop/orders/o-1',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
  {
    handler: 'undoOrderNotes',
    method: 'POST',
    path: '/api/workshop/orders/o-1/notes/undo',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
  {
    handler: 'createInvoiceFromOrder',
    method: 'POST',
    path: '/api/workshop/orders/o-1/create-invoice',
    allowed: BACK_OFFICE,
  },
];

const ALL_ROLES = ['OWNER', 'ADMIN', 'SALES', 'DEMO', 'ACCOUNTING', 'TECH'];

function canActivate(role: string, c: Case): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: c.method,
    path: c.path,
  };
  const context = {
    getClass: () => WorkshopOrdersController,
    getHandler: () =>
      (
        WorkshopOrdersController.prototype as unknown as Record<string, Handler>
      )[c.handler],
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('WorkshopOrdersController permissions (AUT-2025)', () => {
  it('registers the PermissionGuard on every route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('WorkshopOrdersController.'),
    );
    expect(routes).toHaveLength(CASES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  const matrix = CASES.flatMap((c) =>
    ALL_ROLES.map((role) => ({ c, role, handler: c.handler })),
  );

  it.each(matrix)(
    'role $role on $handler follows the table',
    async ({ c, role }) => {
      if (c.allowed.includes(role)) {
        await expect(canActivate(role, c)).resolves.toBe(true);
      } else {
        await expect(canActivate(role, c)).rejects.toThrow(ForbiddenException);
      }
    },
  );

  it('denies ACCOUNTING on every write route and keeps GET allowed', async () => {
    for (const c of CASES) {
      if (c.method === 'GET') {
        await expect(canActivate('ACCOUNTING', c)).resolves.toBe(true);
      } else {
        await expect(canActivate('ACCOUNTING', c)).rejects.toThrow(
          ForbiddenException,
        );
      }
    }
  });
});
