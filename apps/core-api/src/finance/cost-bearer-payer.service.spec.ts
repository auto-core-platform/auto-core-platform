import { describe, expect, it, vi, type Mock } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CostBearer } from '@prisma/client';
import { CostBearerPayerService } from './cost-bearer-payer.service.js';

function build(overrides: Record<string, unknown> = {}, role = 'ADMIN') {
  const prisma = {
    costBearerPayer: {
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'p1', payer_customer: null }),
      update: vi.fn().mockResolvedValue({ id: 'p1', payer_customer: null }),
      deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    customer: { findFirst: vi.fn().mockResolvedValue({ id: 'c1' }) },
    brand: { findFirst: vi.fn().mockResolvedValue({ id: 7 }) },
    laborPriceGroup: { findFirst: vi.fn().mockResolvedValue({ id: 'g1' }) },
    ...overrides,
  };
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn().mockReturnValue({ role }),
  };
  const service = new CostBearerPayerService(
    prisma as never,
    tenantContext as never,
  );
  return { prisma, service };
}

describe('CostBearerPayerService', () => {
  it('lists only the payers of the tenant, with the payer name', async () => {
    const { prisma, service } = build();
    prisma.costBearerPayer.findMany.mockResolvedValue([
      {
        id: 'p1',
        cost_bearer: CostBearer.WARRANTY,
        brand_id: null,
        payer_customer_id: 'c1',
        labor_price_group_id: null,
        payer_customer: {
          type: 'COMPANY',
          company_name: 'Importer GmbH',
          first_name: '',
          last_name: '',
        },
      },
    ]);
    const rows = await service.list();
    expect(rows[0].payer_name).toBe('Importer GmbH');
    expect(prisma.costBearerPayer.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
    );
  });

  it('creates a payer per make when none exists yet', async () => {
    const { prisma, service } = build();
    await service.upsert({
      cost_bearer: CostBearer.WARRANTY,
      brand_id: 7,
      payer_customer_id: 'c1',
      labor_price_group_id: 'g1',
    });
    expect(prisma.costBearerPayer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          tenant_id: 'tenant-1',
          cost_bearer: CostBearer.WARRANTY,
          brand_id: 7,
          legal_entity_id: null,
          payer_customer_id: 'c1',
          labor_price_group_id: 'g1',
        },
      }),
    );
  });

  it('updates the existing payer of the same bearer and make instead of adding a second one', async () => {
    const { prisma, service } = build();
    prisma.costBearerPayer.findFirst.mockResolvedValue({ id: 'p9' });
    await service.upsert({
      cost_bearer: CostBearer.GOODWILL,
      payer_customer_id: 'c1',
    });
    expect(prisma.costBearerPayer.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          cost_bearer: CostBearer.GOODWILL,
          brand_id: null,
          legal_entity_id: null,
        },
      }),
    );
    expect(prisma.costBearerPayer.update).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'p9' } }),
    );
    expect(prisma.costBearerPayer.create).not.toHaveBeenCalled();
  });

  it('keeps one payer per company and make apart from the all-company one', async () => {
    const { prisma, service } = build({
      legalEntity: { findFirst: vi.fn().mockResolvedValue({ id: 'le-2' }) },
    });
    await service.upsert({
      cost_bearer: CostBearer.WARRANTY,
      brand_id: 7,
      legal_entity_id: 'le-2',
      payer_customer_id: 'c1',
    });
    expect(prisma.costBearerPayer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ brand_id: 7, legal_entity_id: 'le-2' }),
      }),
    );
  });

  it('404s a company of another tenant', async () => {
    const { prisma, service } = build({
      legalEntity: { findFirst: vi.fn().mockResolvedValue(null) },
    });
    await expect(
      service.upsert({
        cost_bearer: CostBearer.WARRANTY,
        legal_entity_id: 'foreign',
        payer_customer_id: 'c1',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.costBearerPayer.create).not.toHaveBeenCalled();
  });

  it('404s a payer customer, brand or price group of another tenant', async () => {
    for (const missing of ['customer', 'brand', 'laborPriceGroup']) {
      const { prisma, service } = build();
      (prisma as never as Record<string, { findFirst: Mock }>)[
        missing
      ].findFirst.mockResolvedValue(null);
      await expect(
        service.upsert({
          cost_bearer: CostBearer.WARRANTY,
          brand_id: 7,
          payer_customer_id: 'c1',
          labor_price_group_id: 'g1',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.costBearerPayer.create).not.toHaveBeenCalled();
    }
  });

  it('deletes within the tenant and 404s an unknown payer', async () => {
    const { prisma, service } = build();
    await service.remove('p1');
    expect(prisma.costBearerPayer.deleteMany).toHaveBeenCalledWith({
      where: { id: 'p1', tenant_id: 'tenant-1' },
    });
    prisma.costBearerPayer.deleteMany.mockResolvedValue({ count: 0 });
    await expect(service.remove('nope')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it.each(['SALES', 'ACCOUNTING', 'TECH', 'DEMO'])(
    'only an owner or admin may change payers (%s is refused)',
    async (role) => {
      const { prisma, service } = build({}, role);
      await expect(
        service.upsert({
          cost_bearer: CostBearer.WARRANTY,
          payer_customer_id: 'c1',
        }),
      ).rejects.toThrow(ForbiddenException);
      await expect(service.remove('p1')).rejects.toThrow(ForbiddenException);
      expect(prisma.costBearerPayer.create).not.toHaveBeenCalled();
      expect(prisma.costBearerPayer.deleteMany).not.toHaveBeenCalled();
    },
  );
});
