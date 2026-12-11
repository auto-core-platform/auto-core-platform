import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { VendorController } from './vendor.controller.js';

type Handler = (...args: never[]) => unknown;

const HANDLERS = {
  payablesByVendor: { method: 'GET', path: '/api/vendors/payables' },
  getPayables: { method: 'GET', path: '/api/vendors/v1/payables' },
  getInvoices: { method: 'GET', path: '/api/vendors/v1/invoices' },
} as const;
type HandlerName = keyof typeof HANDLERS;
const NAMES = Object.keys(HANDLERS) as HandlerName[];

function canActivate(role: string, handler: HandlerName): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    ...HANDLERS[handler],
  };
  const context = {
    getClass: () => VendorController,
    getHandler: () => VendorController.prototype[handler] as Handler,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('Vendor payables routes permissions (AUT-1841)', () => {
  it.each(NAMES)('denies ACCOUNTING and TECH on %s with 403', async (name) => {
    for (const role of ['ACCOUNTING', 'TECH']) {
      await expect(canActivate(role, name)).rejects.toThrow(ForbiddenException);
    }
  });

  it.each(['OWNER', 'ADMIN', 'SALES', 'DEMO'])(
    'allows %s to read every payables route',
    async (role) => {
      for (const name of NAMES) {
        await expect(canActivate(role, name)).resolves.toBe(true);
      }
    },
  );
});
