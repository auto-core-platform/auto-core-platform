import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { DunningEnabledGuard } from './dunning.guard.js';

function guard(flag: boolean | null, role: string) {
  const prisma = {
    financeSettings: {
      findFirst: jest
        .fn()
        .mockResolvedValue(flag === null ? null : { dunning_enabled: flag }),
    },
  } as unknown as PrismaService;
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ role }),
  } as unknown as TenantContextService;
  return new DunningEnabledGuard(prisma, tenantContext);
}

describe('DunningEnabledGuard', () => {
  it.each([false, null])('answers 404 when the flag is %s', async (flag) => {
    await expect(guard(flag, 'OWNER').canActivate()).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('allows an admin when the flag is on', async () => {
    await expect(guard(true, 'ADMIN').canActivate()).resolves.toBe(true);
  });

  it('forbids a non-admin when the flag is on', async () => {
    await expect(guard(true, 'SALES').canActivate()).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
