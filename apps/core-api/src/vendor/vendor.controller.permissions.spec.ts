import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { OPERATION_TABLE } from '../permissions/operation-table.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { VendorController } from './vendor.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type Route = { handler: string; method: string; path: string };

const WRITES: Route[] = [
  { handler: 'create', method: 'POST', path: '/api/vendors' },
  { handler: 'update', method: 'PUT', path: '/api/vendors/v1' },
  { handler: 'remove', method: 'DELETE', path: '/api/vendors/v1' },
  // Duplicate hint of the create dialog and the vendor page: needs the create permission.
  {
    handler: 'findDuplicates',
    method: 'POST',
    path: '/api/vendors/duplicates',
  },
];

const READS: Route[] = [
  { handler: 'findAll', method: 'GET', path: '/api/vendors' },
  { handler: 'cappedCount', method: 'GET', path: '/api/vendors/capped-count' },
  { handler: 'findOne', method: 'GET', path: '/api/vendors/v1' },
  { handler: 'getArticles', method: 'GET', path: '/api/vendors/v1/articles' },
  {
    handler: 'getOpenOrders',
    method: 'GET',
    path: '/api/vendors/v1/open-orders',
  },
  {
    handler: 'getBankHistory',
    method: 'GET',
    path: '/api/vendors/v1/bank-history',
  },
  {
    handler: 'payablesByVendor',
    method: 'GET',
    path: '/api/vendors/payables',
  },
  { handler: 'getPayables', method: 'GET', path: '/api/vendors/v1/payables' },
  { handler: 'getInvoices', method: 'GET', path: '/api/vendors/v1/invoices' },
];

const OPEN_ORDERS_ROUTE: Route = {
  handler: 'getOpenOrders',
  method: 'GET',
  path: '/api/vendors/v1/open-orders',
};

function canActivate(role: string, route: Route): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => VendorController,
    getHandler: () =>
      (VendorController.prototype as unknown as Record<string, Handler>)[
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

describe('VendorController permissions (AUT-1829)', () => {
  it('classifies every controller handler in the operation table', () => {
    const handlers = Object.getOwnPropertyNames(
      VendorController.prototype,
    ).filter(
      (name) => name !== 'constructor' && !name.startsWith('findAllOff'),
    );
    const classified = handlers.filter(
      (name) => `VendorController.${name}` in OPERATION_TABLE,
    );
    const routed = [...WRITES, ...READS].map((r) => r.handler);
    expect([...routed].sort()).toEqual([...classified].sort());
  });

  it.each(
    ['ACCOUNTING', 'MECHANIC', 'DEMO', 'TECH'].flatMap((role) =>
      WRITES.filter(
        (route) => role !== 'ACCOUNTING' || route.handler === 'remove',
      ).map((route) => [role, route.handler, route] as const),
    ),
  )('denies %s on %s with 403', async (role, _handler, route) => {
    await expect(canActivate(role, route)).rejects.toThrow(ForbiddenException);
  });

  it.each(
    [...READS, ...WRITES.filter((route) => route.handler !== 'remove')].map(
      (route) => ['ACCOUNTING', route.handler, route] as const,
    ),
  )('allows %s on %s (AUT-1826, AUT-3257)', async (role, _handler, route) => {
    await expect(canActivate(role, route)).resolves.toBe(true);
  });

  it.each(
    ['MECHANIC'].map(
      (role) => [role, OPEN_ORDERS_ROUTE.handler, OPEN_ORDERS_ROUTE] as const,
    ),
  )('denies %s on %s with 403', async (role, _handler, route) => {
    await expect(canActivate(role, route)).rejects.toThrow(ForbiddenException);
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on every write and read route',
    async (role) => {
      for (const route of [...WRITES, ...READS]) {
        await expect(canActivate(role, route)).resolves.toBe(true);
      }
    },
  );
});
