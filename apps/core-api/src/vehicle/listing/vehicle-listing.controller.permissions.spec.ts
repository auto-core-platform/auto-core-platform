import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../../api-root.module.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../../permissions/route-inventory.js';
import { VehicleListingController } from './vehicle-listing.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  getPriceHistory: {
    method: 'GET',
    path: '/api/vehicle-stock/v1/listing/price-history',
  },
  checkPrice: {
    method: 'GET',
    path: '/api/vehicle-stock/v1/listing/price-check',
  },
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
    getClass: () => VehicleListingController,
    getHandler: () => VehicleListingController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehicleListingController price routes permissions (AUT-3594)', () => {
  it('registers both routes', () => {
    const paths = listRegisteredRoutes(ApiRootModule).map((r) => r.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/vehicle-stock/:vehicleId/listing/price-history',
        '/api/vehicle-stock/:vehicleId/listing/price-check',
      ]),
    );
  });

  it.each(['getPriceHistory', 'checkPrice'] as const)(
    'WHEN an ADMIN calls %s THEN it is allowed',
    async (handler) => {
      await expect(canActivate('ADMIN', handler)).resolves.toBe(true);
    },
  );

  it.each(['getPriceHistory', 'checkPrice'] as const)(
    'WHEN a TECH calls %s THEN it is refused',
    async (handler) => {
      await expect(canActivate('TECH', handler)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});
