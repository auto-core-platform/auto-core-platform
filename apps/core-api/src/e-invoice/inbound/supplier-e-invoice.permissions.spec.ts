import { type ExecutionContext, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../../api-root.module.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../../permissions/route-inventory.js';
import { SupplierEInvoiceController } from './supplier-e-invoice.controller.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const ROUTE = '/api/supplier-e-invoices';
const WRITES = {
  validate: `${ROUTE}/r1/validate`,
  createDraft: `${ROUTE}/r1/draft`,
  attach: `${ROUTE}/r1/attach`,
} as const;
const READS = {
  findAll: ROUTE,
  findOne: `${ROUTE}/r1`,
  getComparison: `${ROUTE}/r1/comparison`,
} as const;
const PATHS = { ...WRITES, ...READS };
type HandlerName = keyof typeof PATHS;

const writes = Object.keys(WRITES) as HandlerName[];
const reads = Object.keys(READS) as HandlerName[];

function canActivate(role: LegacyRole, handler: HandlerName): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role)),
    },
  } as never);
  const context = {
    getClass: () => SupplierEInvoiceController,
    getHandler: () => SupplierEInvoiceController.prototype[handler] as Handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: handler in WRITES ? 'POST' : 'GET',
        path: PATHS[handler],
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('received e-invoice permissions (AUT-4302)', () => {
  it('guards every route with the PermissionGuard', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter((route) =>
      route.id.startsWith('SupplierEInvoiceController.'),
    );
    expect(routes).toHaveLength(9);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each([...writes, ...reads])('denies TECH %s', async (handler) => {
    await expect(canActivate('TECH', handler)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(writes)('denies DEMO %s', async (handler) => {
    await expect(canActivate('DEMO', handler)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(reads)('lets DEMO read %s', async (handler) => {
    await expect(canActivate('DEMO', handler)).resolves.toBe(true);
  });

  it.each<LegacyRole>(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])(
    'allows %s every route',
    async (role) => {
      for (const handler of [...writes, ...reads]) {
        await expect(canActivate(role, handler)).resolves.toBe(true);
      }
    },
  );
});
