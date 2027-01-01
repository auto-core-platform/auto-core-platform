import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { WorkshopCapacityController } from './workshop-capacity.controller.js';
import { WorkshopController } from './workshop.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type ControllerClass = { prototype: object; name: string };

interface Case {
  controller: ControllerClass;
  handler: string;
  method: string;
  path: string;
  allowed: readonly string[];
}

const BACK_OFFICE = ['OWNER', 'ADMIN', 'SALES'];

const CASES: readonly Case[] = [
  {
    controller: WorkshopController,
    handler: 'register',
    method: 'POST',
    path: '/api/workshop/register',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'search',
    method: 'GET',
    path: '/api/workshop/search',
    allowed: [...BACK_OFFICE, 'DEMO', 'ACCOUNTING'],
  },
  {
    controller: WorkshopController,
    handler: 'getBoardResources',
    method: 'GET',
    path: '/api/workshop/resources',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
  {
    controller: WorkshopController,
    handler: 'getBoardActive',
    method: 'GET',
    path: '/api/workshop/board/active',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
  {
    controller: WorkshopController,
    handler: 'assignBoard',
    method: 'PATCH',
    path: '/api/workshop/board/assign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'getReassignPreview',
    method: 'GET',
    path: '/api/workshop/board/reassign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopController,
    handler: 'reassignBoard',
    method: 'POST',
    path: '/api/workshop/board/reassign',
    allowed: BACK_OFFICE,
  },
  {
    controller: WorkshopCapacityController,
    handler: 'getCapacityWeek',
    method: 'GET',
    path: '/api/workshop/capacity',
    allowed: [...BACK_OFFICE, 'DEMO'],
  },
];

function canActivate(role: string, c: Case): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: c.method,
    path: c.path,
  };
  const context = {
    getClass: () => c.controller,
    getHandler: () =>
      (c.controller.prototype as Record<string, unknown>)[c.handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('Workshop board/capacity permissions (AUT-1854)', () => {
  it('registers the PermissionGuard on every route of both controllers', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter(
      (route) =>
        route.id.startsWith('WorkshopController.') ||
        route.id.startsWith('WorkshopCapacityController.'),
    );

    expect(routes).toHaveLength(CASES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(CASES.filter((c) => !c.allowed.includes('ACCOUNTING')))(
    'denies ACCOUNTING on $handler with 403',
    async (c) => {
      await expect(canActivate('ACCOUNTING', c)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(CASES)('denies TECH on $handler with 403', async (c) => {
    await expect(canActivate('TECH', c)).rejects.toThrow(ForbiddenException);
  });

  it.each(CASES)('allows the table roles on $handler', async (c) => {
    for (const role of c.allowed) {
      await expect(canActivate(role, c)).resolves.toBe(true);
    }
  });

  it('keeps DEMO read-only: denied on register and assign', async () => {
    for (const c of CASES.filter((x) => !x.allowed.includes('DEMO'))) {
      await expect(canActivate('DEMO', c)).rejects.toThrow(ForbiddenException);
    }
  });
});
