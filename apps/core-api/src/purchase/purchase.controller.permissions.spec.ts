import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { PurchaseController } from './purchase.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  createPurchaseOrder: { method: 'POST', path: '/api/purchase-orders' },
  receiveItems: { method: 'POST', path: '/api/purchase-orders/p1/receive' },
  listReceipts: { method: 'GET', path: '/api/purchase-orders/p1/receipts' },
  reverseReceipt: {
    method: 'POST',
    path: '/api/purchase-orders/p1/receipts/r1/reverse',
  },
  correctReceipt: {
    method: 'PATCH',
    path: '/api/purchase-orders/p1/receipts/r1',
  },
  markAsSent: { method: 'POST', path: '/api/purchase-orders/p1/mark-as-sent' },
  cancel: { method: 'POST', path: '/api/purchase-orders/p1/cancel' },
  send: { method: 'POST', path: '/api/purchase-orders/p1/send' },
  supplierInformed: {
    method: 'POST',
    path: '/api/purchase-orders/p1/supplier-informed',
  },
  getPdf: { method: 'GET', path: '/api/purchase-orders/p1/pdf' },
  cappedCount: { method: 'GET', path: '/api/purchase-orders/capped-count' },
  findAll: { method: 'GET', path: '/api/purchase-orders' },
  findOne: { method: 'GET', path: '/api/purchase-orders/p1' },
  getHistory: { method: 'GET', path: '/api/purchase-orders/p1/history' },
  update: { method: 'PATCH', path: '/api/purchase-orders/p1' },
  remove: { method: 'DELETE', path: '/api/purchase-orders/p1' },
  getPurchaseOrderItems: {
    method: 'GET',
    path: '/api/purchase-orders/p1/items',
  },
  getPurchaseOrderItem: {
    method: 'GET',
    path: '/api/purchase-orders/p1/items/i1',
  },
  addItems: { method: 'POST', path: '/api/purchase-orders/p1/items' },
  updateItem: { method: 'PATCH', path: '/api/purchase-orders/p1/items/i1' },
  deleteItem: { method: 'DELETE', path: '/api/purchase-orders/p1/items/i1' },
} as const;

type HandlerName = keyof typeof HANDLERS;
const HANDLER_NAMES = Object.keys(HANDLERS) as HandlerName[];
const WRITES = HANDLER_NAMES.filter((n) => HANDLERS[n].method !== 'GET');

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
    getClass: () => PurchaseController,
    getHandler: () => PurchaseController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('PurchaseController permissions (AUT-1553)', () => {
  it('registers the PermissionGuard on every purchase order route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('PurchaseController.'),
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

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every purchase order route',
    async (role) => {
      for (const name of HANDLER_NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );

  it('lets DEMO read but not write', async () => {
    await expect(canActivate('DEMO', 'findAll')).resolves.toBe(true);
    await expect(canActivate('DEMO', 'findOne')).resolves.toBe(true);
    await expect(canActivate('DEMO', 'getPdf')).resolves.toBe(true);
    for (const name of WRITES) {
      await expect(canActivate('DEMO', name)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });
});
