import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { VehicleStockController } from './vehicle-stock.controller.js';
import { StockPrepFeeCostController } from './stock-prep-fee-cost.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  createCost: { method: 'POST', path: '/api/vehicle-stock/v1/costs' },
  reverseCost: {
    method: 'POST',
    path: '/api/vehicle-stock/v1/costs/e1/reverse',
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
    getClass: () => VehicleStockController,
    getHandler: () => VehicleStockController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('vehicle cost routes permissions (AUT-1706)', () => {
  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on book and cancel with 403',
    async (role) => {
      for (const name of Object.keys(HANDLERS) as HandlerName[]) {
        await expect(canActivate(role, name)).rejects.toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on book and cancel',
    async (role) => {
      for (const name of Object.keys(HANDLERS) as HandlerName[]) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});

describe('preparation fee cost routes permissions (AUT-4682)', () => {
  const routes = [
    ['list', 'GET'],
    ['save', 'PUT'],
  ] as const;

  function canUse(
    role: string,
    [handler, method]: (typeof routes)[number],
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
      method,
      path: '/api/workshop/orders/o1/fee-costs',
    };
    return new PermissionGuard(resolver).canActivate({
      getClass: () => StockPrepFeeCostController,
      getHandler: () =>
        StockPrepFeeCostController.prototype[handler] as Handler,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext);
  }

  it.each(['ACCOUNTING', 'TECH', 'DEMO'])(
    'denies %s with 403',
    async (role) => {
      for (const route of routes) {
        await expect(canUse(role, route)).rejects.toThrow(ForbiddenException);
      }
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])('allows %s', async (role) => {
    for (const route of routes) {
      await expect(canUse(role, route)).resolves.toBe(true);
    }
  });
});
