import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { OPERATION_TABLE } from '../../permissions/operation-table.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { SalesOrderCheckoutController } from './sales-order-checkout.controller.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';

function canActivate(role: string): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => SalesOrderCheckoutController,
    getHandler: () =>
      Object.getOwnPropertyDescriptor(
        SalesOrderCheckoutController.prototype,
        'checkout',
      )!.value as () => unknown,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: 'GET',
        path: '/api/sales-orders/o1/checkout',
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('SalesOrderCheckoutController permissions (AUT-4731)', () => {
  it('needs the right to invoice a sales order', () => {
    expect(
      OPERATION_TABLE['SalesOrderCheckoutController.checkout'],
    ).toMatchObject({ permissions: ['sales.order.invoice'] });
  });

  it.each(['ACCOUNTING', 'TECH', 'DEMO'])(
    'denies %s with 403',
    async (role) => {
      await expect(canActivate(role)).rejects.toThrow(ForbiddenException);
    },
  );

  it.each(['OWNER', 'ADMIN', 'SALES'])('allows %s', async (role) => {
    await expect(canActivate(role)).resolves.toBe(true);
  });
});
