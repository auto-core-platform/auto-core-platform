import { Prisma } from '@prisma/client';
import { lastValueFrom, of } from 'rxjs';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { applyDueLaborRates } from './labor-rate-change.helpers.js';
import { LaborRateChangeInterceptor } from './labor-rate-change.interceptor.js';

const rate = new Prisma.Decimal(105);
const mockPrisma = {
  laborRateChange: { findMany: jest.fn(), deleteMany: jest.fn() },
  laborOperation: { updateMany: jest.fn() },
  laborCategory: { updateMany: jest.fn() },
  $transaction: jest.fn(),
};
const prisma = mockPrisma as unknown as PrismaService;

describe('planned labor rates (AUT-3443)', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );
  });

  it('writes due rates into operation and category and removes them', async () => {
    mockPrisma.laborRateChange.findMany.mockResolvedValue([
      { id: 'r1', labor_operation_id: 'op', labor_category_id: null, hourly_rate: rate },
      { id: 'r2', labor_operation_id: null, labor_category_id: 'cat', hourly_rate: rate },
    ]);

    await applyDueLaborRates(prisma, 'tenant-1', '2031-01-01');

    expect(mockPrisma.laborRateChange.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', valid_from: { lte: new Date('2031-01-01T00:00:00.000Z') } },
      orderBy: { valid_from: 'asc' },
    });
    expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith({
      where: { id: 'op', tenant_id: 'tenant-1' },
      data: { hourly_rate: rate },
    });
    expect(mockPrisma.laborCategory.updateMany).toHaveBeenCalledWith({
      where: { id: 'cat', tenant_id: 'tenant-1' },
      data: { default_hourly_rate: rate },
    });
    expect(mockPrisma.laborRateChange.deleteMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', id: { in: ['r1', 'r2'] } },
    });
  });

  describe('interceptor', () => {
    const next: CallHandler = { handle: () => of('handled') };
    const context = {} as ExecutionContext;
    const interceptorFor = (tenantId: string | undefined) =>
      new LaborRateChangeInterceptor(prisma, {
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
