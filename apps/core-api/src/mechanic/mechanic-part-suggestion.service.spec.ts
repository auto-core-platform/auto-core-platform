import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { mockSiteAccess } from './mechanic.spec.support.js';
import { MechanicPartSuggestionService } from './mechanic-part-suggestion.service.js';

describe('MechanicPartSuggestionService', () => {
  const task = {
    id: 't1',
    mechanic_id: 'm1',
    bay_id: null,
    workshop_order: { mechanic_id: null, bay_id: null, site_id: 'site-1' },
  };
  const prisma = {
    workshopTask: { findFirst: vi.fn() },
    catalogItem: { findMany: vi.fn() },
    inventoryStock: { findMany: vi.fn() },
  };
  const service = new MechanicPartSuggestionService(
    prisma as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
    mockSiteAccess,
  );

  beforeEach(() => {
    vi.clearAllMocks();
    prisma.workshopTask.findFirst.mockResolvedValue(task);
  });

  it('returns nothing for a query shorter than two characters', async () => {
    await expect(service.search('m1', 't1', ' a ')).resolves.toEqual([]);
    expect(prisma.catalogItem.findMany).not.toHaveBeenCalled();
  });

  it('rejects a task that is not assigned to the mechanic', async () => {
    await expect(service.search('other', 't1', 'oil')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('is tenant and site scoped, matches every word and exposes availability only', async () => {
    prisma.catalogItem.findMany.mockResolvedValue([
      { id: 'c1', sku: 'OF-1', name: 'Ölfilter Continental', ean: '4001' },
      { id: 'c2', sku: 'OF-2', name: 'Ölfilter Bosch', ean: null },
    ]);
    prisma.inventoryStock.findMany.mockResolvedValue([
      {
        catalog_item_id: 'c1',
        quantity_on_hand: new Prisma.Decimal(5),
        quantity_reserved: new Prisma.Decimal(1),
      },
      {
        catalog_item_id: 'c2',
        quantity_on_hand: new Prisma.Decimal(2),
        quantity_reserved: new Prisma.Decimal(2),
      },
    ]);

    const result = await service.search('m1', 't1', 'ölfilter conti');

    expect(result).toEqual([
      { sku: 'OF-1', name: 'Ölfilter Continental', ean: '4001', inStock: true },
      { sku: 'OF-2', name: 'Ölfilter Bosch', ean: null, inStock: false },
    ]);
    const where = prisma.catalogItem.findMany.mock.calls[0][0].where;
    expect(where.tenant_id).toBe('tenant-1');
    // Two words plus the filter that leaves out deactivated parts (AUT-3143).
    expect(where.AND).toHaveLength(3);
    expect(prisma.inventoryStock.findMany.mock.calls[0][0].where).toMatchObject(
      {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        // AUT-3543: goods on the way, held as damaged or already picked are not in stock.
        location: {
          type: { notIn: ['staging_tote', 'in_transit', 'blocked'] },
        },
      },
    );
    expect(JSON.stringify(result)).not.toMatch(/price/i);
  });
});
