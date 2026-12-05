import {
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
    findMany: jest.fn(),
    create: jest.fn(),
    updateMany: jest.fn(),
    findFirstOrThrow: jest.fn(),
  },
  workshopTaskLineItem: { updateMany: jest.fn() },
  invoiceItem: { updateMany: jest.fn() },
};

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
    ...overrides,
  };
}

describe('LaborPriceGroupService', () => {
  let service: LaborPriceGroupService;
  const getAuthenticatedUser = jest.fn();

  beforeEach(() => {
    jest.resetAllMocks();
    getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    service = new LaborPriceGroupService(
      mockPrisma as unknown as PrismaService,
      {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser,
      } as unknown as TenantContextService,
    );
  });

  it('lists the tenant groups with numeric rates', async () => {
    mockPrisma.laborPriceGroup.findMany.mockResolvedValue([row()]);
    const result = await service.findAll();
    expect(mockPrisma.laborPriceGroup.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1' },
      orderBy: [{ code: 'asc' }],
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
    mockPrisma.laborPriceGroup.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborPriceGroup.findFirstOrThrow.mockResolvedValue(
      row({ is_active: false }),
    );
    const result = await service.update('pg-1', { is_active: false });
    expect(mockPrisma.laborPriceGroup.updateMany).toHaveBeenCalledWith({
      where: { id: 'pg-1', tenant_id: 'tenant-1' },
      data: { is_active: false },
    });
    expect(result.is_active).toBe(false);
  });

  it('answers 404 for an unknown or foreign group', async () => {
    mockPrisma.laborPriceGroup.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.update('other', { name: 'x' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('a rate change touches neither order lines nor invoice lines', async () => {
    mockPrisma.laborPriceGroup.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborPriceGroup.findFirstOrThrow.mockResolvedValue(
      row({ hourly_rate: new Prisma.Decimal('120.00') }),
    );
    await service.update('pg-1', { hourly_rate: 120 });
    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.invoiceItem.updateMany).not.toHaveBeenCalled();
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
    },
  );
});
