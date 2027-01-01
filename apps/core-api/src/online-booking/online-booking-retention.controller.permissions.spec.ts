import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { OnlineBookingRetentionController } from './online-booking-retention.controller.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

const HANDLERS = {
  status: { method: 'GET', path: '/api/online-booking/retention' },
  approve: { method: 'POST', path: '/api/online-booking/retention/approve' },
} as const;

function canActivate(
  role: string,
  handler: keyof typeof HANDLERS,
): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue(memberRow(role as LegacyRole)),
    },
  } as never);
  const context = {
    getClass: () => OnlineBookingRetentionController,
    getHandler: () => OnlineBookingRetentionController.prototype[handler],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role },
        ...HANDLERS[handler],
      }),
    }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(resolver).canActivate(context);
}

describe('OnlineBookingRetentionController permissions (AUT-3782)', () => {
  it.each(['OWNER', 'ADMIN'])('lets %s read and approve', async (role) => {
    await expect(canActivate(role, 'status')).resolves.toBe(true);
    await expect(canActivate(role, 'approve')).resolves.toBe(true);
  });

  it('lets SALES read but denies the approval with 403', async () => {
    await expect(canActivate('SALES', 'status')).resolves.toBe(true);
    await expect(canActivate('SALES', 'approve')).rejects.toThrow(
      ForbiddenException,
    );
  });

  it.each(['ACCOUNTING', 'TECH'])('denies %s with 403', async (role) => {
    await expect(canActivate(role, 'status')).rejects.toThrow(
      ForbiddenException,
    );
    await expect(canActivate(role, 'approve')).rejects.toThrow(
      ForbiddenException,
    );
  });
});
