import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { VehicleNoticeController } from './vehicle-notice.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type Route = { handler: string; method: string; path: string };

const OPEN: Route = {
  handler: 'listOpen',
  method: 'GET',
  path: '/api/vehicle-notices/open',
};
const OPEN_MAKES: Route = {
  handler: 'listOpenMakes',
  method: 'GET',
  path: '/api/vehicle-notices/open/makes',
};
const LIST: Route = {
  handler: 'list',
  method: 'GET',
  path: '/api/vehicles/v1/notices',
};
const WRITES: Route[] = [
  { handler: 'create', method: 'POST', path: '/api/vehicles/v1/notices' },
  { handler: 'update', method: 'PATCH', path: '/api/vehicles/v1/notices/n1' },
  {
    handler: 'resolve',
    method: 'POST',
    path: '/api/vehicles/v1/notices/n1/resolve',
  },
];

function canActivate(role: string, route: Route): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: route.method,
    path: route.path,
  };
  const context = {
    getClass: () => VehicleNoticeController,
    getHandler: () =>
      (VehicleNoticeController.prototype as unknown as Record<string, Handler>)[
        route.handler
      ],
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('Vehicle notice permissions (AUT-1799)', () => {
  it('registers the PermissionGuard on every notice route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('VehicleNoticeController.'),
    );
    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect([route.id, route.guardTypes]).toEqual([
        route.id,
        expect.arrayContaining([PermissionGuard]),
      ]);
    }
  });

  it('denies ACCOUNTING on the open-actions list with 403', async () => {
    await expect(canActivate('ACCOUNTING', OPEN)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('denies ACCOUNTING on the open-makes list with 403', async () => {
    await expect(canActivate('ACCOUNTING', OPEN_MAKES)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'keeps %s on the open-makes list',
    async (role) => {
      await expect(canActivate(role, OPEN_MAKES)).resolves.toBe(true);
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'keeps %s on the open-actions list',
    async (role) => {
      await expect(canActivate(role, OPEN)).resolves.toBe(true);
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES', 'TECH', 'ACCOUNTING', 'DEMO'])(
    'keeps %s read access on the per-vehicle notices',
    async (role) => {
      await expect(canActivate(role, LIST)).resolves.toBe(true);
    },
  );

  it('denies ACCOUNTING on notice writes', async () => {
    for (const route of WRITES) {
      await expect(canActivate('ACCOUNTING', route)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  const CREATE_CAMPAIGN: Route = {
    handler: 'createCampaign',
    method: 'POST',
    path: '/api/vehicles/v1/campaigns',
  };

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'lets %s create a recall or campaign (AUT-3665)',
    async (role) => {
      await expect(canActivate(role, CREATE_CAMPAIGN)).resolves.toBe(true);
    },
  );

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])(
    'denies %s the creation of a recall or campaign with 403 (AUT-3665)',
    async (role) => {
      await expect(canActivate(role, CREATE_CAMPAIGN)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );
});
