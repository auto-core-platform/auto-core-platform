import { AccountingWriteGuard } from '../permissions/accounting-write.guard.js';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { InvoicesController } from '../invoices/invoices.controller.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { SalesOrderController } from './sales-order/sales-order.controller.js';
import { SalesController } from './sales.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;
type Route = {
  controller: new (...args: never[]) => object;
  handler: string;
  method: string;
  path: string;
};

const WRITES: Route[] = [
  {
    controller: SalesController,
    handler: 'createDraft',
    method: 'POST',
    path: '/api/sales/invoices',
  },
  {
    controller: SalesController,
    handler: 'updateDraft',
    method: 'PATCH',
    path: '/api/sales/invoices/i1',
  },
  {
    controller: SalesController,
    handler: 'finalize',
    method: 'PUT',
    path: '/api/sales/invoices/i1/finalize',
  },
  {
    controller: InvoicesController,
    handler: 'createDraft',
    method: 'POST',
    path: '/api/invoices/drafts',
  },
  {
    controller: InvoicesController,
    handler: 'updateDiscounts',
    method: 'PATCH',
    path: '/api/invoices/i1/discounts',
  },
  {
    controller: InvoicesController,
    handler: 'issue',
    method: 'PATCH',
    path: '/api/invoices/i1/issue',
  },
  {
    controller: SalesOrderController,
    handler: 'createInvoice',
    method: 'POST',
    path: '/api/sales-orders/o1/create-invoice',
  },
];

/** AUT-3324: rendering the frozen PDF of an issued invoice changes nothing on it. */
const PDF_GENERATION: Route = {
  controller: InvoicesController,
  handler: 'generatePdf',
  method: 'POST',
  path: '/api/invoices/i1/pdf',
};

const READS: Route[] = [
  {
    controller: SalesController,
    handler: 'findAll',
    method: 'GET',
    path: '/api/sales/invoices',
  },
  {
    controller: SalesController,
    handler: 'findOne',
    method: 'GET',
    path: '/api/sales/invoices/i1',
  },
  {
    controller: SalesController,
    handler: 'billableOrders',
    method: 'GET',
    path: '/api/sales/invoices/billable-orders',
  },
  {
    controller: SalesController,
    handler: 'unbilledDeliveries',
    method: 'GET',
    path: '/api/sales/invoices/unbilled-deliveries',
  },
  {
    controller: InvoicesController,
    handler: 'getPdf',
    method: 'GET',
    path: '/api/invoices/i1/pdf',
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
  return new PermissionGuard(resolver).canActivate(contextFor(role, route));
}

function contextFor(role: string, route: Route): ExecutionContext {
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: route.method,
    path: route.path,
  };
  return {
    getType: () => 'http',
    getClass: () => route.controller,
    getHandler: () =>
      (route.controller.prototype as Record<string, Handler>)[route.handler],
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const label = (r: Route) => `${r.controller.name}.${r.handler}`;

describe('Sales invoicing permissions (AUT-1582)', () => {
  it('registers the PermissionGuard on every sales, invoice and sales-order route', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      /^(SalesController|InvoicesController|SalesOrderController)\./.test(
        route.id,
      ),
    );

    expect(routes.length).toBeGreaterThan(0);
    for (const route of routes) {
      expect([route.id, route.guardTypes]).toEqual([
        route.id,
        expect.arrayContaining([PermissionGuard]),
      ]);
    }
  });

  it.each(WRITES.map((r) => [label(r), r] as const))(
    'denies ACCOUNTING on %s with 403',
    async (_name, route) => {
      await expect(canActivate('ACCOUNTING', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it.each(READS.map((r) => [label(r), r] as const))(
    'keeps ACCOUNTING read access on %s',
    async (_name, route) => {
      await expect(canActivate('ACCOUNTING', route)).resolves.toBe(true);
    },
  );

  it('lets ACCOUNTING generate a missing invoice PDF past the write guard (AUT-3324)', async () => {
    expect(
      new AccountingWriteGuard().canActivate(
        contextFor('ACCOUNTING', PDF_GENERATION),
      ),
    ).toBe(true);
    await expect(canActivate('ACCOUNTING', PDF_GENERATION)).resolves.toBe(true);
  });

  it('keeps TECH out of invoice PDF generation and download', async () => {
    const download = READS.find((route) => route.handler === 'getPdf')!;
    for (const route of [PDF_GENERATION, download]) {
      await expect(canActivate('TECH', route)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['OWNER', 'ADMIN', 'SALES'])(
    'still allows %s on every write and read route',
    async (role) => {
      for (const route of [...WRITES, PDF_GENERATION, ...READS]) {
        await expect(canActivate(role, route)).resolves.toBe(true);
      }
    },
  );

  it('lets DEMO read but not write', async () => {
    for (const route of READS) {
      await expect(canActivate('DEMO', route)).resolves.toBe(true);
    }
    for (const route of WRITES) {
      await expect(canActivate('DEMO', route)).rejects.toThrow(
        ForbiddenException,
      );
    }
  });

  it.each(['billableOrders', 'unbilledDeliveries'])(
    'denies MECHANIC the read %s with 403 (AUT-1594, AUT-4540)',
    async (handler) => {
      const route = READS.find((r) => r.handler === handler) as Route;
      await expect(canActivate('MECHANIC', route)).rejects.toThrow(
        ForbiddenException,
      );
    },
  );

  it('rejects a caller without an active membership', async () => {
    const resolver = new PermissionResolver({
      tenantMember: {
        findFirst: jest
          .fn<(args: object) => Promise<object | null>>()
          .mockResolvedValue(null),
      },
    } as never);
    const route = WRITES[0];
    const context = {
      getClass: () => route.controller,
      getHandler: () =>
        (route.controller.prototype as Record<string, Handler>)[route.handler],
      switchToHttp: () => ({
        getRequest: () => ({
          user: { userId: 'uid-1', tenantId: 'tenant-1', role: 'SALES' },
          method: route.method,
          path: route.path,
        }),
      }),
    } as unknown as ExecutionContext;

    await expect(
      new PermissionGuard(resolver).canActivate(context),
    ).rejects.toThrow(ForbiddenException);
  });
});
