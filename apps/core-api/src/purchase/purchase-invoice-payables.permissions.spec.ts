import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PurchaseInvoiceController } from './purchase-invoice.controller.js';

type Handler = (...args: never[]) => unknown;

/** The payables page (AUT-2587) reads the bill list; its role gate is `purchase.invoice.read`. */
function canListBills(role: string): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const context = {
    getClass: () => PurchaseInvoiceController,
    getHandler: () => PurchaseInvoiceController.prototype.findAll as Handler,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: 'GET',
        path: '/api/purchase-invoices',
        query: { status: 'POSTED', due: 'skonto' },
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('payables list permissions (AUT-2587)', () => {
  it('WHEN a role without bill rights lists open bills THEN the API answers 403', async () => {
    await expect(canListBills('TECH')).rejects.toThrow(ForbiddenException);
  });

  it.each(['OWNER', 'ADMIN', 'SALES', 'ACCOUNTING', 'DEMO'])(
    'WHEN %s lists open bills THEN access is granted',
    async (role) => {
      await expect(canListBills(role)).resolves.toBe(true);
    },
  );
});
