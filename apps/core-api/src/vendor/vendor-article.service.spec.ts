import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { VendorArticleService } from './vendor-article.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';

const DAY = new Date('2020-01-01T00:00:00Z');

function harness() {
  const prisma = {
    vendor: { findFirst: vi.fn().mockResolvedValue({ id: 'vendor-1' }) },
    catalogItem: { findFirst: vi.fn().mockResolvedValue({ id: 'part-1' }) },
    vendorArticle: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn(),
      create: vi.fn().mockResolvedValue({ id: 'link-1' }),
      update: vi.fn().mockResolvedValue({ id: 'link-1' }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const service = new VendorArticleService(
    prisma as unknown as PrismaService,
    {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    } as unknown as TenantContextService,
  );
  return { prisma, service };
}

const dto = { catalogItemId: 'part-1', vendorArticleNo: ' AB-1 ' };

describe('VendorArticleService (AUT-3712)', () => {
  it('assigns a part with number and price in the tenant', async () => {
    const { prisma, service } = harness();

    await service.create('vendor-1', { ...dto, lastCost: 12.5 });

    expect(prisma.catalogItem.findFirst).toHaveBeenCalledWith({
      where: { id: 'part-1', tenant_id: 'tenant-1' },
      select: { id: true },
    });
    expect(prisma.vendorArticle.create).toHaveBeenCalledWith({
      data: {
        tenant_id: 'tenant-1',
        vendor_id: 'vendor-1',
        catalog_item_id: 'part-1',
        vendor_article_no: 'AB-1',
        last_cost: 12.5,
        last_cost_at: expect.any(Date),
      },
    });
  });

  it('gives a link remembered from a receipt its number and keeps its price', async () => {
    const { prisma, service } = harness();
    prisma.vendorArticle.findMany.mockResolvedValue([
      { id: 'link-1', vendor_article_no: '', last_cost: new Prisma.Decimal(9) },
    ]);

    await service.create('vendor-1', dto);

    expect(prisma.vendorArticle.update).toHaveBeenCalledWith({
      where: { id: 'link-1', tenant_id: 'tenant-1' },
      data: { vendor_article_no: 'AB-1' },
    });
    expect(prisma.vendorArticle.create).not.toHaveBeenCalled();
  });

  it('rejects a number the part already has, in any case', async () => {
    const { prisma, service } = harness();
    prisma.vendorArticle.findMany.mockResolvedValue([
      { id: 'link-1', vendor_article_no: 'ab-1', last_cost: null },
    ]);

    await expect(service.create('vendor-1', dto)).rejects.toMatchObject({
      response: { code: 'VENDOR_ARTICLE_EXISTS' },
    });
  });

  it('rejects a vendor or part of another tenant', async () => {
    const { prisma, service } = harness();
    prisma.catalogItem.findFirst.mockResolvedValue(null);
    await expect(service.create('vendor-1', dto)).rejects.toMatchObject({
      response: { code: 'VENDOR_ARTICLE_PART_NOT_FOUND' },
    });

    prisma.vendor.findFirst.mockResolvedValue(null);
    await expect(service.create('vendor-1', dto)).rejects.toThrow(
      'Vendor vendor-1 not found',
    );
    expect(prisma.vendorArticle.create).not.toHaveBeenCalled();
  });

  it('moves the price date only when the price changes', async () => {
    const { prisma, service } = harness();
    prisma.vendorArticle.findFirst.mockResolvedValue({
      last_cost: new Prisma.Decimal(9),
      last_cost_at: DAY,
    });

    await service.update('vendor-1', 'link-1', { lastCost: 9 });
    await service.update('vendor-1', 'link-1', { lastCost: null });

    expect(prisma.vendorArticle.update.mock.calls.map(([a]) => a.data)).toEqual(
      [{ last_cost: 9 }, { last_cost: null, last_cost_at: null }],
    );
  });

  it('answers a clash of numbers with a conflict', async () => {
    const { prisma, service } = harness();
    prisma.vendorArticle.findFirst.mockResolvedValue({ last_cost: null });
    prisma.vendorArticle.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    await expect(
      service.update('vendor-1', 'link-1', { vendorArticleNo: 'X' }),
    ).rejects.toMatchObject({ response: { code: 'VENDOR_ARTICLE_EXISTS' } });
  });

  it('removes only a link of this tenant and vendor', async () => {
    const { prisma, service } = harness();

    await service.remove('vendor-1', 'link-1');
    expect(prisma.vendorArticle.deleteMany).toHaveBeenCalledWith({
      where: { id: 'link-1', tenant_id: 'tenant-1', vendor_id: 'vendor-1' },
    });

    prisma.vendorArticle.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.remove('vendor-1', 'link-1')).rejects.toMatchObject({
      response: { code: 'VENDOR_ARTICLE_NOT_FOUND' },
    });
  });
});
