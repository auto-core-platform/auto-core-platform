import { describe, expect, it } from 'vitest';
import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { LaborCostRateWriteGuard } from './labor-cost-rate-write.guard.js';

const guardFor = (role: string) =>
  new LaborCostRateWriteGuard({
    getAuthenticatedUser: () => ({ role }),
  } as unknown as TenantContextService);

const request = (body: unknown) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ body }) }),
  }) as unknown as ExecutionContext;

describe('LaborCostRateWriteGuard (AUT-3137)', () => {
  it('refuses a sales member who sets an internal cost rate', async () => {
    await expect(
      guardFor('SALES').canActivate(
        request({ items: [{ internalCostRate: 40 }] }),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it.each([
    ['no rate', { items: [{ quantity: 1 }] }],
    ['a null rate', { items: [{ internalCostRate: null }] }],
    ['no items', {}],
  ])('lets a sales member save lines with %s', async (_name, body) => {
    await expect(guardFor('SALES').canActivate(request(body))).resolves.toBe(
      true,
    );
  });

  it('lets an admin set the rate', async () => {
    await expect(
      guardFor('ADMIN').canActivate(
        request({ items: [{ internalCostRate: 40 }] }),
      ),
    ).resolves.toBe(true);
  });
});
