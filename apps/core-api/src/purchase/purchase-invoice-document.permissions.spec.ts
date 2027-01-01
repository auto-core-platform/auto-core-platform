import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { ApiRootModule } from '../api-root.module.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { listRegisteredRoutes } from '../permissions/route-inventory.js';
import { PurchaseInvoiceController } from './purchase-invoice.controller.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  uploadDocument: {
    method: 'POST',
    path: '/api/purchase-invoices/i1/document',
  },
  downloadDocument: {
    method: 'GET',
    path: '/api/purchase-invoices/i1/document',
  },
  findAll: { method: 'GET', path: '/api/purchase-invoices' },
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
  const context = {
    getClass: () => PurchaseInvoiceController,
    getHandler: () => PurchaseInvoiceController.prototype[handler] as Handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        ...HANDLERS[handler],
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('purchase bill document permissions (AUT-1538)', () => {
  it('guards the document routes with the PermissionGuard', () => {
    const routes = listRegisteredRoutes(ApiRootModule).filter(
      (route) =>
        route.id === 'PurchaseInvoiceController.uploadDocument' ||
        route.id === 'PurchaseInvoiceController.downloadDocument',
    );
    expect(routes).toHaveLength(2);
    for (const route of routes) {
      expect(route.guardTypes).toContain(PermissionGuard);
    }
  });

  it.each(['TECH', 'DEMO'])('denies %s the upload with 403', async (role) => {
    await expect(canActivate(role, 'uploadDocument')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('denies TECH the download with 403', async () => {
    await expect(canActivate('TECH', 'downloadDocument')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING'])(
    'allows %s both routes',
    async (role) => {
      await expect(canActivate(role, 'uploadDocument')).resolves.toBe(true);
      await expect(canActivate(role, 'downloadDocument')).resolves.toBe(true);
    },
  );

  it('lets DEMO read the document', async () => {
    await expect(canActivate('DEMO', 'downloadDocument')).resolves.toBe(true);
  });

  // The payables page (AUT-2587) reads the bill list; its gate is purchase.invoice.read.
  it('WHEN a role without bill rights lists open bills THEN the API answers 403', async () => {
    await expect(canActivate('TECH', 'findAll')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING', 'DEMO'])(
    'WHEN %s lists open bills THEN access is granted',
    async (role) => {
      await expect(canActivate(role, 'findAll')).resolves.toBe(true);
    },
  );
});
