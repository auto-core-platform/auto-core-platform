import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { OPERATION_TABLE } from '../../permissions/operation-table.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { SalesDeliveryController } from '../delivery/sales-delivery.controller.js';
import { SalesOrderController } from './sales-order.controller.js';
import { SalesOrderDocumentController } from './sales-order-document.controller.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type Route = { handler: string; method: string; path: string };

const WRITES: Route[] = [
  { handler: 'create', method: 'POST', path: '/api/sales-orders' },
  {
    handler: 'walkInSale',
    method: 'POST',
    path: '/api/sales-orders/walk-in-customer',
  },
  { handler: 'update', method: 'PATCH', path: '/api/sales-orders/o1' },
  { handler: 'remove', method: 'DELETE', path: '/api/sales-orders/o1' },
  { handler: 'cancel', method: 'POST', path: '/api/sales-orders/o1/cancel' },
  {
    handler: 'createInvoice',
    method: 'POST',
    path: '/api/sales-orders/o1/create-invoice',
  },
  { handler: 'pick', method: 'POST', path: '/api/sales-orders/o1/picks' },
  {
    handler: 'createPartialInvoice',
    method: 'POST',
    path: '/api/sales-orders/o1/create-partial-invoice',
  },
  {
    handler: 'releasePicks',
    method: 'POST',
    path: '/api/sales-orders/o1/release-picks',
  },
];

const PART_SEARCH: Route = {
  handler: 'searchParts',
  method: 'GET',
  path: '/api/sales-orders/o1/parts',
};

const READS: Route[] = [
  { handler: 'findAll', method: 'GET', path: '/api/sales-orders' },
  {
    handler: 'cappedCount',
    method: 'GET',
    path: '/api/sales-orders/capped-count',
  },
  { handler: 'findOne', method: 'GET', path: '/api/sales-orders/o1' },
];

function canActivate(
  role: string,
  route: Route,
  controller: object = SalesOrderController,
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => controller,
    getHandler: () =>
      (controller as { prototype: Record<string, Handler> }).prototype[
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

describe('SalesOrderController permissions (AUT-1614)', () => {
  it('classifies every controller handler in the operation table', () => {
    const handlers = Object.getOwnPropertyNames(
      SalesOrderController.prototype,
    ).filter((name) => name !== 'constructor');
    const classified = handlers.filter(
      (name) => `SalesOrderController.${name}` in OPERATION_TABLE,
    );
    const routed = [...WRITES, PART_SEARCH, ...READS].map((r) => r.handler);
    expect([...routed].sort()).toEqual([...classified].sort());
  });

  it('gates the partial invoice exactly like create invoice (AUT-3373)', () => {
    expect(
      OPERATION_TABLE['SalesOrderController.createPartialInvoice'],
    ).toEqual(OPERATION_TABLE['SalesOrderController.createInvoice']);
  });

  it.each(WRITES.map((r) => [r.handler, r] as const))(
    'denies ACCOUNTING on %s with 403',
    async (_name, route) => {
      await expect(canActivate('ACCOUNTING', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('denies TECH on pick with 403 (AUT-3372)', async () => {
    const pick = WRITES.find((route) => route.handler === 'pick')!;
    await expect(canActivate('TECH', pick)).rejects.toThrow(ForbiddenException);
  });

  it('denies TECH the walk-in customer with 403 (AUT-3368)', async () => {
    await expect(
      canActivate('TECH', {
        handler: 'walkInSale',
        method: 'POST',
        path: '/api/sales-orders/walk-in-customer',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each(['ACCOUNTING', 'TECH'])(
    'denies %s on the order part search with 403 (AUT-3362)',
    async (role) => {
      await expect(canActivate(role, PART_SEARCH)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s on the order part search (AUT-3362)',
    async (role) => {
      await expect(canActivate(role, PART_SEARCH)).resolves.toBe(true);
    },
  );

  it.each(READS.map((r) => [r.handler, r] as const))(
    'keeps ACCOUNTING read access on %s',
    async (_name, route) => {
      await expect(canActivate('ACCOUNTING', route)).resolves.toBe(true);
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every write and read route',
    async (role) => {
      for (const route of [...WRITES, ...READS]) {
        await expect(canActivate(role, route)).resolves.toBe(true);
      }
    },
  );
});

describe('SalesDeliveryController permissions (AUT-4530)', () => {
  const HAND_OVER: Route = {
    handler: 'handOver',
    method: 'POST',
    path: '/api/sales-orders/o1/hand-over',
  };
  const RETURN_ROUTES: Route[] = [
    {
      handler: 'returnGoods',
      method: 'POST',
      path: '/api/sales-orders/o1/delivery/returns',
    },
    {
      handler: 'returnBins',
      method: 'GET',
      path: '/api/sales-orders/o1/delivery/return-bins',
    },
  ];

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'allows %s to hand an order over',
    async (role) => {
      await expect(
        canActivate(role, HAND_OVER, SalesDeliveryController),
      ).resolves.toBe(true);
    },
  );

  it.each(['ACCOUNTING', 'TECH', 'DEMO'])(
    'denies %s the handover with 403',
    async (role) => {
      await expect(
        canActivate(role, HAND_OVER, SalesDeliveryController),
      ).rejects.toThrow(ForbiddenException);
    },
  );

  describe.each(RETURN_ROUTES.map((route) => [route.handler, route] as const))(
    '%s (AUT-4534)',
    (_name, route) => {
      it.each(['OWNER', 'ADMIN', 'SALES'])('allows %s', async (role) => {
        await expect(
          canActivate(role, route, SalesDeliveryController),
        ).resolves.toBe(true);
      });

      it.each(['ACCOUNTING', 'TECH', 'DEMO'])(
        'denies %s with 403',
        async (role) => {
          await expect(
            canActivate(role, route, SalesDeliveryController),
          ).rejects.toThrow(ForbiddenException);
        },
      );
    },
  );
});

describe('SalesOrderDocumentController permissions (AUT-3371)', () => {
  const DOCUMENT: Route = {
    handler: 'document',
    method: 'GET',
    path: '/api/sales-orders/o1/document/pick-list',
  };

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])(
    'allows %s to print',
    async (role) => {
      await expect(
        canActivate(role, DOCUMENT, SalesOrderDocumentController),
      ).resolves.toBe(true);
    },
  );

  it('denies TECH with 403', async () => {
    await expect(
      canActivate('TECH', DOCUMENT, SalesOrderDocumentController),
    ).rejects.toThrow(ForbiddenException);
  });
});
