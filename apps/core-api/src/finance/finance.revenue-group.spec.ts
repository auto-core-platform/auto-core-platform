import { describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { FinanceService } from './finance.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const TENANT_ID = '00000000-0000-4000-8000-0000000000b2';

const row = (over: Record<string, unknown> = {}) => ({
  id: 7,
  tenant_id: TENANT_ID,
  name: 'Ersatzteile 20%',
  tax_rate: new Prisma.Decimal(20),
  account_number: '4000',
  is_default: false,
  is_active: true,
  _count: { catalog_items: 3, marginRules: 2 },
  ...over,
});

function setup() {
  const prisma = {
    $transaction: vi.fn(),
    revenueGroup: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([row()]),
      findFirst: vi
        .fn()
        .mockResolvedValue({ id: 7, is_default: false, is_active: true }),
      update: vi.fn().mockResolvedValue(row({ account_number: '4010' })),
    },
  };
  prisma.$transaction.mockImplementation(
    (work: (tx: typeof prisma) => Promise<unknown>) => work(prisma),
  );
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue(TENANT_ID),
  } as unknown as TenantContextService;
  const service = new FinanceService(
    prisma as unknown as PrismaService,
    tenantContext,
    {} as SiteContextService,
  );
  return { service, prisma };
}

describe('FinanceService revenue groups (AUT-2169)', () => {
  it('lists tenant-scoped groups with usage counts', async () => {
    const { service, prisma } = setup();
    const result = await service.getRevenueGroups();
    expect(prisma.revenueGroup.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { tenant_id: TENANT_ID } }),
    );
    expect(result[0]).toMatchObject({
      is_active: true,
      catalog_item_count: 3,
      margin_rule_count: 2,
    });
    expect(result[0]).not.toHaveProperty('_count');
  });

  it('updates name and account inside the tenant scope', async () => {
    const { service, prisma } = setup();
    const result = await service.updateRevenueGroup(7, {
      account_number: '4010',
    });
    expect(prisma.revenueGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7, tenant_id: TENANT_ID } }),
    );
    expect(prisma.revenueGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7, tenant_id: TENANT_ID },
        data: { account_number: '4010' },
      }),
    );
    expect(result.account_number).toBe('4010');
  });

  it('deactivates a non-default group', async () => {
    const { service, prisma } = setup();
    await service.updateRevenueGroup(7, { is_active: false });
    expect(prisma.revenueGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { is_active: false } }),
    );
  });

  it('404s for a group of another tenant', async () => {
    const { service, prisma } = setup();
    prisma.revenueGroup.findFirst.mockResolvedValue(null);
    await expect(
      service.updateRevenueGroup(99, { name: 'x' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.revenueGroup.update).not.toHaveBeenCalled();
  });

  it('refuses to deactivate the default group', async () => {
    const { service, prisma } = setup();
    prisma.revenueGroup.findFirst.mockResolvedValue({ id: 7, is_default: true });
    await expect(
      service.updateRevenueGroup(7, { is_active: false }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.revenueGroup.update).not.toHaveBeenCalled();
  });

  it('AUT-3465: makes an active group the only default of the tenant', async () => {
    const { service, prisma } = setup();
    await service.updateRevenueGroup(7, { is_default: true });
    expect(prisma.revenueGroup.updateMany).toHaveBeenCalledWith({
      where: { tenant_id: TENANT_ID, is_default: true },
      data: { is_default: false },
    });
    expect(prisma.revenueGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { is_default: true } }),
    );
  });

  it('AUT-3465: refuses an inactive group as default', async () => {
    const { service, prisma } = setup();
    prisma.revenueGroup.findFirst.mockResolvedValue({
      id: 7,
      is_default: false,
      is_active: false,
    });
    await expect(
      service.updateRevenueGroup(7, { is_default: true }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.revenueGroup.updateMany).not.toHaveBeenCalled();
    expect(prisma.revenueGroup.update).not.toHaveBeenCalled();
  });

  it('maps a duplicate name to a conflict', async () => {
    const { service, prisma } = setup();
    prisma.revenueGroup.update.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.updateRevenueGroup(7, { name: 'Werkstatt' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
