import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { WorkshopController } from './workshop.controller.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';

type Handler = (...args: never[]) => unknown;
type Route = {
  controller: typeof WorkshopController | typeof WorkshopOrdersController;
  handler: string;
  method: string;
  path: string;
};

const WRITES: Route[] = [
  {
    controller: WorkshopController,
    handler: 'register',
    method: 'POST',
    path: '/api/workshop/register',
  },
  {
    controller: WorkshopOrdersController,
    handler: 'create',
    method: 'POST',
    path: '/api/workshop/orders',
  },
];

const SEARCH: Route = {
  controller: WorkshopController,
  handler: 'search',
  method: 'GET',
  path: '/api/workshop/search',
};

function canActivate(role: string, route: Route): Promise<boolean> {
  const findFirst = jest
    .fn<(args: { where: { tenant_id?: string } }) => Promise<object | null>>()
    .mockResolvedValue({ role, demo_access_expires_at: null });
  const resolver = new PermissionResolver({
    tenantMember: { findFirst },
  } as never);
  const context = {
    getClass: () => route.controller,
    getHandler: () =>
      (route.controller.prototype as unknown as Record<string, Handler>)[
        route.handler
      ],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: route.method,
        path: route.path,
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('Workshop intake permissions (AUT-1959)', () => {
  it('classifies every intake handler in the operation table', () => {
    for (const route of [...WRITES, SEARCH]) {
      expect(
        `${route.controller.name}.${route.handler}` in OPERATION_TABLE,
      ).toBe(true);
    }
  });

  it.each(WRITES.map((r) => [r.handler, r] as const))(
    'denies ACCOUNTING on %s with 403',
    async (_name, route) => {
      await expect(canActivate('ACCOUNTING', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(WRITES.map((r) => [r.handler, r] as const))(
    'denies TECH on %s with 403',
    async (_name, route) => {
      await expect(canActivate('TECH', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('keeps ACCOUNTING read access on search', async () => {
    await expect(canActivate('ACCOUNTING', SEARCH)).resolves.toBe(true);
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on register, create and search',
    async (role) => {
      for (const route of [...WRITES, SEARCH]) {
        await expect(canActivate(role, route)).resolves.toBe(true);
      }
    },
  );
});
