import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { InventoryCostSummaryService } from './inventory-cost-summary.service.js';

const receipt = (cost: number, reference: string | null) => ({
  cost_basis: new Prisma.Decimal(cost),
  createdAt: new Date('2026-01-15T10:00:00.000Z'),
  reference_id: reference,
});

describe('InventoryCostSummaryService', () => {
  const prisma = {
    site: { findFirst: vi.fn(), findMany: vi.fn() },
    inventoryValuation: { findFirst: vi.fn() },
    inventoryTransaction: { findMany: vi.fn() },
    creditNote: { findMany: vi.fn() },
  };
  const tenantContext = {
    getAuthenticatedUser: vi.fn(),
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
  };
  const service = new InventoryCostSummaryService(
    prisma as unknown as PrismaService,
    tenantContext as unknown as TenantContextService,
    {
      getSiteId: vi.fn().mockResolvedValue('site-1'),
    } as unknown as SiteContextService,
  );

  beforeEach(() => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    prisma.site.findFirst.mockResolvedValue({ legal_entity_id: 'le-1' });
    prisma.site.findMany.mockResolvedValue([{ id: 'site-1' }]);
    prisma.inventoryValuation.findFirst.mockResolvedValue(null);
    prisma.creditNote.findMany.mockResolvedValue([]);
  });

  it('skips a newer credit-note return for the last purchase', async () => {
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      receipt(25, 'GS-1'),
      receipt(30, 'PO-1'),
    ]);
    prisma.creditNote.findMany.mockResolvedValue([{ credit_number: 'GS-1' }]);

    const summary = await service.findForCaller('item-1');

    expect(summary?.last_purchase?.unit_cost).toBe('30.0000');
  });

  it('reports no last purchase when only credit-note returns exist', async () => {
    prisma.inventoryTransaction.findMany.mockResolvedValue([
      receipt(25, 'GS-1'),
    ]);
    prisma.creditNote.findMany.mockResolvedValue([{ credit_number: 'GS-1' }]);

    const summary = await service.findForCaller('item-1');

    expect(summary?.last_purchase).toBeNull();
  });

  it('reads nothing for a caller without the purchase cost right', async () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });
    prisma.site.findFirst.mockClear();

    await expect(service.findForCaller('item-1')).resolves.toBeUndefined();
    expect(prisma.site.findFirst).not.toHaveBeenCalled();
  });
});
