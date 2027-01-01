import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { OPERATION_TABLE } from '../../permissions/operation-table.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { WorkshopOrderCheckoutController } from './workshop-order-checkout.controller.js';

function canActivate(role: string): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => WorkshopOrderCheckoutController,
    getHandler: () =>
      Object.getOwnPropertyDescriptor(
        WorkshopOrderCheckoutController.prototype,
        'checkout',
      )!.value as () => unknown,
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        method: 'GET',
        path: '/api/invoices/workshop-orders/o1/checkout',
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('WorkshopOrderCheckoutController permissions (AUT-4738)', () => {
  it('needs the right to create a draft invoice', () => {
    expect(
      OPERATION_TABLE['WorkshopOrderCheckoutController.checkout'],
    ).toMatchObject({ permissions: ['invoice.draft.create'] });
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
