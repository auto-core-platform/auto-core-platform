import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { lastValueFrom, of } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LaborRateChangeApplier } from './labor-rate-change.applier.js';
import { applyDueLaborRates } from './labor-rate-change.helpers.js';
import { LaborRateChangeInterceptor } from './labor-rate-change.interceptor.js';

const rate = new Prisma.Decimal(105);
const mockPrisma = {
  laborRateChange: { findMany: vi.fn(), deleteMany: vi.fn() },
  laborOperation: { updateMany: vi.fn() },
  laborCategory: { updateMany: vi.fn() },
  $transaction: vi.fn(),
};
const prisma = mockPrisma as unknown as PrismaService;

describe('planned labor rates (AUT-3443)', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );
  });

  const change = (id: string, target: object, plannedBy = 'owner-1') => ({
    id,
    labor_operation_id: null,
    labor_category_id: null,
    ...target,
    hourly_rate: rate,
    valid_from: new Date('2031-01-01T00:00:00.000Z'),
    created_by_user_id: plannedBy,
  });

  it('writes due rates into operations and category and removes them', async () => {
    mockPrisma.laborRateChange.findMany.mockResolvedValue([
      change('r1', { labor_operation_id: 'op-1' }),
      change('r2', { labor_operation_id: 'op-2' }),
      change('r3', { labor_category_id: 'cat' }),
    ]);
    mockPrisma.laborRateChange.deleteMany.mockResolvedValue({ count: 3 });

    await applyDueLaborRates(prisma, 'tenant-1', '2031-01-01');

    expect(mockPrisma.laborRateChange.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        valid_from: { lte: new Date('2031-01-01T00:00:00.000Z') },
      },
      orderBy: { valid_from: 'asc' },
    });
    expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['op-1', 'op-2'] } },
      data: { hourly_rate: rate },
    });
    expect(mockPrisma.laborCategory.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['cat'] } },
      data: { default_hourly_rate: rate },
    });
    expect(mockPrisma.laborRateChange.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['r1', 'r2', 'r3'] } },
    });
  });

  it('writes as a job of the planning user, not of the requesting one', async () => {
    mockPrisma.laborRateChange.findMany.mockResolvedValue([
      change('r1', { labor_category_id: 'cat' }, 'owner-1'),
    ]);
    mockPrisma.laborRateChange.deleteMany.mockResolvedValue({ count: 1 });
    const actors: unknown[] = [];
    mockPrisma.laborCategory.updateMany.mockImplementation(() => {
      actors.push([
        TenantContextStorage.getUser()?.userId,
        TenantContextStorage.getRequestMeta()?.source,
      ]);
    });

    await TenantContextStorage.run(async () => {
      TenantContextStorage.setUser({
        userId: 'mechanic',
        email: '',
        tenantId: 'tenant-1',
        role: 'TECH',
      });
      await applyDueLaborRates(prisma, 'tenant-1', '2031-01-01');
      expect(TenantContextStorage.getUser()?.userId).toBe('mechanic');
    });

    expect(actors).toEqual([['owner-1', 'JOB']]);
  });

  it('writes nothing when another request already took the rows', async () => {
    mockPrisma.laborRateChange.findMany.mockResolvedValue([
      change('r1', { labor_operation_id: 'op-1' }),
    ]);
    mockPrisma.laborRateChange.deleteMany.mockResolvedValue({ count: 0 });

    await applyDueLaborRates(prisma, 'tenant-1', '2031-01-01');

    expect(mockPrisma.laborOperation.updateMany).not.toHaveBeenCalled();
  });

  describe('interceptor', () => {
    const next: CallHandler = { handle: () => of('handled') };
    const context = {} as ExecutionContext;
    const interceptorFor = (tenantId: string | undefined) =>
      new LaborRateChangeInterceptor(new LaborRateChangeApplier(prisma), {
        getAuthenticatedUser: () => (tenantId ? { tenantId } : undefined),
      } as unknown as TenantContextService);

    it('passes through without a tenant', async () => {
      await expect(
        lastValueFrom(interceptorFor(undefined).intercept(context, next)),
      ).resolves.toBe('handled');
      expect(mockPrisma.laborRateChange.findMany).not.toHaveBeenCalled();
    });

    it('still handles the request when applying fails', async () => {
      mockPrisma.laborRateChange.findMany.mockRejectedValue(new Error('down'));
      await expect(
        lastValueFrom(interceptorFor('tenant-1').intercept(context, next)),
      ).resolves.toBe('handled');
    });
  });
});
