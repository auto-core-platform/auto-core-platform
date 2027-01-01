import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { VehiclePurchaseController } from './vehicle-purchase.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  create: { method: 'POST', path: '/api/vehicle-purchases' },
  checkVin: { method: 'GET', path: '/api/vehicle-purchases/vin-check' },
  findAll: { method: 'GET', path: '/api/vehicle-purchases' },
  findOne: { method: 'GET', path: '/api/vehicle-purchases/p1' },
  updateDraft: { method: 'PATCH', path: '/api/vehicle-purchases/p1' },
  confirmTaxBasis: {
    method: 'POST',
    path: '/api/vehicle-purchases/p1/tax-basis',
  },
  receive: { method: 'POST', path: '/api/vehicle-purchases/p1/receive' },
  addOpeningPrice: {
    method: 'POST',
    path: '/api/vehicle-purchases/p1/opening-price',
  },
  cancel: { method: 'POST', path: '/api/vehicle-purchases/p1/cancel' },
  remove: { method: 'DELETE', path: '/api/vehicle-purchases/p1' },
  getReversalStatus: {
    method: 'GET',
    path: '/api/vehicle-purchases/p1/reversal',
  },
  reverse: { method: 'POST', path: '/api/vehicle-purchases/p1/reverse' },
} as const;

type HandlerName = keyof typeof HANDLERS;
const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];
/** AUT-3576: cancelling a received purchase is for owner and admin only. */
const ADMIN_ONLY: HandlerName[] = ['getReversalStatus', 'reverse'];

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
    getClass: () => VehiclePurchaseController,
    getHandler: () => VehiclePurchaseController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('VehiclePurchaseController permissions (AUT-1689)', () => {
  it('registers the PermissionGuard on every vehicle purchase route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('VehiclePurchaseController.'),
    );

    expect(routes).toHaveLength(HANDLER_NAMES.length);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on every vehicle purchase route with 403',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN'])(
    'allows %s on every vehicle purchase route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );

  it('allows SALES everything but the cancellation of a received purchase', async () => {
    for (const name of HANDLER_NAMES) {
      const result = canActivate('SALES', name);
      if (ADMIN_ONLY.includes(name)) {
        await expect(result).rejects.toThrow(ForbiddenException);
      } else {
        await expect(result).resolves.toBe(true);
      }
    }
  });
});
