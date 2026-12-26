import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { PermissionGuard } from '../../permissions/permission.guard.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { PurchaseReplenishmentController } from './replenishment.controller.js';

function canActivate(role: string): Promise<boolean> {
  const resolver = new PermissionResolver({
    tenantMember: {
      findFirst: jest
        .fn<(args: object) => Promise<object | null>>()
        .mockResolvedValue({ role, demo_access_expires_at: null }),
    },
  } as never);
  const request = {
    user: { userId: 'uid-1', tenantId: 'tenant-1', role },
    method: 'GET',
    path: '/api/parts-replenishment',
  };
  return new PermissionGuard(resolver).canActivate({
    getClass: () => PurchaseReplenishmentController,
    getHandler: () => PurchaseReplenishmentController.prototype.findProposals,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext);
}

describe('GET /parts-replenishment permissions (AUT-3142)', () => {
  it.each(['OWNER', 'ADMIN', 'SALES'])('allows %s', async (role) => {
    await expect(canActivate(role)).resolves.toBe(true);
  });

  it.each(['TECH', 'ACCOUNTING', 'DEMO'])('refuses %s', async (role) => {
    await expect(canActivate(role)).rejects.toThrow(ForbiddenException);
  });
});
