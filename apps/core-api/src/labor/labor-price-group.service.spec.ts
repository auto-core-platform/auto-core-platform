import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LaborController } from './labor.controller.js';
import { LaborPriceGroupService } from './labor-price-group.service.js';

const NOW = new Date('2026-01-01T00:00:00.000Z');

const mockPrisma = {
  laborPriceGroup: {
    findMany: vi.fn(),
    create: vi.fn(),
    findFirst: vi.fn(),
    update: vi.fn(),
  },
  laborPriceGroupRate: { create: vi.fn(), upsert: vi.fn() },
  workshopTaskLineItem: { updateMany: vi.fn(), count: vi.fn() },
  invoiceItem: { updateMany: vi.fn() },
  $transaction: vi.fn(),
};

const TODAY = '2026-12-11';

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pg-1',
    tenant_id: 'tenant-1',
    code: 'SYN-A',
    name: 'Synthetic A',
    hourly_rate: new Prisma.Decimal('95.50'),
    is_active: true,
    created_at: NOW,
    updated_at: NOW,
    rates: [],
    ...overrides,
  };
}

describe('LaborPriceGroupService', () => {
  let service: LaborPriceGroupService;
  const getAuthenticatedUser = vi.fn();

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers({ now: new Date(`${TODAY}T10:00:00.000Z`) });
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(mockPrisma),
    );
    getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    service = new LaborPriceGroupService(
      mockPrisma as unknown as PrismaService,
      {
        getTenantId: vi.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser,
      } as unknown as TenantContextService,
    );
  });

  afterEach(() => vi.useRealTimers());

  it('lists the tenant groups with numeric rates', async () => {
    mockPrisma.laborPriceGroup.findMany.mockResolvedValue([row()]);
    const result = await service.findAll();
    expect(mockPrisma.laborPriceGroup.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      orderBy: [{ code: 'asc' }],
      include: { rates: { orderBy: { valid_from: 'desc' } } },
    });
    expect(result.data).toEqual([
      expect.objectContaining({ code: 'SYN-A', hourly_rate: 95.5 }),
    ]);
  });

  it('creates an active group scoped to the tenant', async () => {
    mockPrisma.laborPriceGroup.create.mockResolvedValue(row());
    await service.create({
      code: 'SYN-A',
      name: 'Synthetic A',
      hourly_rate: 95.5,
    });
    expect(mockPrisma.laborPriceGroup.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        code: 'SYN-A',
        is_active: true,
      }),
    });
  });

  it('maps a duplicate code to a conflict', async () => {
    mockPrisma.laborPriceGroup.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    await expect(
      service.create({ code: 'SYN-A', name: 'Synthetic A', hourly_rate: 1 }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('deactivates a group by id within the tenant', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(row());
    mockPrisma.laborPriceGroup.update.mockResolvedValue(
      row({ is_active: false }),
    );
    const result = await service.update('pg-1', { is_active: false });
    expect(mockPrisma.laborPriceGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'pg-1', tenant_id: 'tenant-1' } }),
    );
    expect(mockPrisma.laborPriceGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'pg-1' } },
        data: { is_active: false },
      }),
    );
    expect(mockPrisma.laborPriceGroupRate.upsert).not.toHaveBeenCalled();
    expect(result.is_active).toBe(false);
  });

  it('answers 404 for an unknown or foreign group', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(null);
    await expect(service.update('other', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a rate change from today updates the base rate and records history', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(row());
    mockPrisma.laborPriceGroup.update.mockResolvedValue(
      row({ hourly_rate: new Prisma.Decimal('120.00') }),
    );
    await service.update('pg-1', { hourly_rate: 120 });
    expect(mockPrisma.laborPriceGroupRate.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        hourly_rate: new Prisma.Decimal('95.50'),
        valid_from: new Date('2026-01-01T00:00:00.000Z'),
      }),
    });
    expect(mockPrisma.laborPriceGroupRate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          valid_from: new Date(`${TODAY}T00:00:00.000Z`),
        }),
      }),
    );
    expect(mockPrisma.laborPriceGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { hourly_rate: new Prisma.Decimal(120) },
      }),
    );
    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.invoiceItem.updateMany).not.toHaveBeenCalled();
  });

  it('saving other fields with an unchanged rate writes no rate history', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(row());
    mockPrisma.laborPriceGroup.update.mockResolvedValue(row({ name: 'New' }));
    await service.update('pg-1', { name: 'New', hourly_rate: 95.5 });
    expect(mockPrisma.laborPriceGroupRate.create).not.toHaveBeenCalled();
    expect(mockPrisma.laborPriceGroupRate.upsert).not.toHaveBeenCalled();
    expect(mockPrisma.laborPriceGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { name: 'New' } }),
    );
  });

  it('a rate planned for the future leaves the current rate untouched', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(row());
    mockPrisma.laborPriceGroup.update.mockResolvedValue(row());
    await service.update('pg-1', {
      hourly_rate: 120,
      valid_from: '2027-01-01',
    });
    expect(mockPrisma.laborPriceGroupRate.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          valid_from: new Date('2027-01-01T00:00:00.000Z'),
        }),
      }),
    );
    expect(mockPrisma.laborPriceGroup.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: {} }),
    );
  });

  it('shows the rate valid today and lists planned changes', async () => {
    mockPrisma.laborPriceGroup.findMany.mockResolvedValue([
      row({
        rates: [
          {
            id: 'r3',
            hourly_rate: new Prisma.Decimal('130.00'),
            valid_from: new Date('2027-01-01T00:00:00.000Z'),
          },
          {
            id: 'r2',
            hourly_rate: new Prisma.Decimal('112.50'),
            valid_from: new Date('2026-06-01T00:00:00.000Z'),
          },
        ],
      }),
    ]);
    const [group] = (await service.findAll()).data;
    expect(group.hourly_rate).toBe(112.5);
    expect(group.rates.map((rate) => rate.valid_from)).toEqual([
      '2027-01-01',
      '2026-06-01',
    ]);
  });

  it('rejects a past date and a date without a rate', async () => {
    await expect(
      service.update('pg-1', { hourly_rate: 120, valid_from: '2026-12-10' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.update('pg-1', { valid_from: '2027-01-01' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('counts open lines with a different stored rate, scoped to the tenant and group', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue({ id: 'pg-1' });
    mockPrisma.workshopTaskLineItem.count.mockResolvedValue(12);
    const result = await service.rateImpact('pg-1', 120, '2027-01-01');
    expect(result).toEqual({ open_positions: 12 });
    expect(mockPrisma.workshopTaskLineItem.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        tenant_id: 'tenant-1',
        type: 'LABOR',
        hourly_rate_snapshot: { not: new Prisma.Decimal(120) },
        workshop_task: expect.objectContaining({
          status: { not: 'DONE' },
          workshop_order: expect.objectContaining({
            customer: { labor_price_group_id: 'pg-1' },
          }),
        }),
      }),
    });
  });

  it('answers 404 for the impact of a foreign group', async () => {
    mockPrisma.laborPriceGroup.findFirst.mockResolvedValue(null);
    await expect(
      service.rateImpact('other', 120, '2027-01-01'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mockPrisma.workshopTaskLineItem.count).not.toHaveBeenCalled();
  });

  it('exposes no delete route for price groups', () => {
    const handlers = Object.getOwnPropertyNames(LaborController.prototype);
    expect(
      handlers.filter(
        (name) => /PriceGroup/.test(name) && /delete|remove/i.test(name),
      ),
    ).toEqual([]);
  });

  it.each(['SALES', 'TECH', 'DEMO', undefined])(
    'refuses writes for role %s',
    async (role) => {
      getAuthenticatedUser.mockReturnValue(role ? { role } : undefined);
      await expect(
        service.create({ code: 'X', name: 'X', hourly_rate: 1 }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.update('pg-1', { name: 'X' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.rateImpact('pg-1', 1, '2027-01-01'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    },
  );
});
