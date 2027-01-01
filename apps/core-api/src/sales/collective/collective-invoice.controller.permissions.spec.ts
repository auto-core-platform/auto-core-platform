import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { CollectiveInvoiceController } from './collective-invoice.controller.js';

const ROUTES = [
  {
    handler: 'overview',
    method: 'GET',
    path: '/api/sales/collective-invoices/overview',
  },
  {
    handler: 'preview',
    method: 'GET',
    path: '/api/sales/collective-invoices/preview',
  },
  { handler: 'issue', method: 'POST', path: '/api/sales/collective-invoices' },
  {
    handler: 'changeRecipient',
    method: 'POST',
    path: '/api/sales/collective-invoices/recipient',
  },
] as const;

function canActivate(
  role: string,
  { handler, method, path }: (typeof ROUTES)[number],
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => CollectiveInvoiceController,
    getHandler: () => CollectiveInvoiceController.prototype[handler],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method,
        path,
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe.each(ROUTES)('collective invoice: $handler (AUT-4537)', (route) => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])('allows %s', async (role) => {
    await expect(canActivate(role, route)).resolves.toBe(true);
  });

  it.each(['SALES', 'TECH', 'DEMO'])('refuses %s', async (role) => {
    await expect(canActivate(role, route)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
