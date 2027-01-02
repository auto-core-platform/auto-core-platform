import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { PurchasePartCostService } from './purchase-part-cost.service.js';

const ITEM = '11111111-1111-4111-8111-111111111111';

describe('PurchasePartCostService (AUT-3137)', () => {
  const findMany = vi.fn<(args: unknown) => Promise<unknown[]>>();
  const service = new PurchasePartCostService(
    { catalogItem: { findMany } } as unknown as PrismaService,
    {
      getTenantId: () => Promise.resolve('tenant-1'),
    } as unknown as TenantContextService,
  );

  beforeEach(() => {
    findMany.mockReset();
  });

  it('returns the catalog cost and the newest price per vendor of the tenant', async () => {
    findMany.mockResolvedValue([
      {
        id: ITEM,
        cost_price: new Prisma.Decimal('12.5'),
        vendorArticles: [
          {
            vendor_id: 'v1',
            last_cost: new Prisma.Decimal('9'),
            updatedAt: new Date('2026-01-01'),
          },
          {
            vendor_id: 'v1',
            last_cost: new Prisma.Decimal('10'),
            updatedAt: new Date('2026-02-01'),
          },
        ],
      },
    ]);

    await expect(service.find(`${ITEM},${ITEM}`)).resolves.toEqual([
      {
        catalogItemId: ITEM,
        cost_price: 12.5,
        vendor_costs: [{ vendor_id: 'v1', last_cost: 10 }],
      },
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', id: { in: [ITEM] } },
      }),
    );
  });

  it('asks for nothing without ids', async () => {
    await expect(service.find('')).resolves.toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it.each([
    'not-a-uuid',
    Array(101)
      .fill(ITEM)
      .map((id, i) => id.slice(0, -3) + String(i).padStart(3, '0'))
      .join(','),
  ])('refuses %s', async (ids) => {
    await expect(service.find(ids)).rejects.toThrow(BadRequestException);
  });
});
