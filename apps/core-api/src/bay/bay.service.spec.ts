import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { BayService } from './bay.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';

const mockPrisma = {
  bay: {
    findFirst: jest.fn(),
    findMany: jest.fn(),
    count: jest.fn(),
    aggregate: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    updateMany: jest.fn(),
    delete: jest.fn(),
    deleteMany: jest.fn(),
  },
  workshopOrder: {
    count: jest.fn(),
  },
  workshopTask: {
    count: jest.fn(),
  },
  workshopBookingRequest: {
    count: jest.fn(),
  },
  $transaction: jest.fn(),
};

describe('BayService', () => {
  let service: BayService;

  const baseBay = {
    id: 'bay-1',
    name: 'Bay A',
    kind: 'OTHER',
    is_active: true,
    sort_order: 1,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    updatedAt: new Date('2026-01-01T00:00:00Z'),
  };

  beforeEach(() => {
    service = new BayService(
      mockPrisma as unknown as PrismaService,
      { getTenantId: jest.fn().mockResolvedValue('tenant-1') } as never,
      asFake<SiteContextService>({
        getSiteId: jest.fn().mockResolvedValue('site-1'),
      }),
    );
    jest.clearAllMocks();
    mockPrisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(mockPrisma),
    );
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopBookingRequest.count.mockResolvedValue(0);
  });

  it('lists active bays by default', async () => {
    mockPrisma.bay.findMany.mockResolvedValue([baseBay]);
    mockPrisma.bay.count.mockResolvedValue(1);

    const result = await service.findAll({});

    expect(mockPrisma.bay.findMany).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', site_id: 'site-1', is_active: true },
      orderBy: [{ sort_order: 'asc' }, { name: 'asc' }],
      skip: 0,
      take: 25,
    });
    expect(result.meta).toEqual({
      total: 1,
      page: 1,
      limit: 25,
      totalPages: 1,
    });
  });

  it('supports includeInactive list filter', async () => {
    mockPrisma.bay.findMany.mockResolvedValue([baseBay]);
    mockPrisma.bay.count.mockResolvedValue(1);

    await service.findAll({ includeInactive: true, page: 2, limit: 10 });

    expect(mockPrisma.bay.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-1', site_id: 'site-1' },
        skip: 10,
        take: 10,
      }),
    );
  });

  it('puts a new bay at the end of the site list and stores its kind', async () => {
    mockPrisma.bay.aggregate.mockResolvedValue({ _max: { sort_order: 4 } });
    mockPrisma.bay.create.mockResolvedValue({ ...baseBay, kind: 'ALIGNMENT' });

    const result = await service.create({ name: 'Bay A', kind: 'ALIGNMENT' });

    expect(mockPrisma.bay.aggregate).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', site_id: 'site-1' },
      _max: { sort_order: true },
    });
    expect(mockPrisma.bay.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        site_id: 'site-1',
        kind: 'ALIGNMENT',
        sort_order: 5,
      }),
    });
    expect(result.kind).toBe('ALIGNMENT');
  });

  it('starts the order at 0 for the first bay of a site', async () => {
    mockPrisma.bay.aggregate.mockResolvedValue({ _max: { sort_order: null } });
    mockPrisma.bay.create.mockResolvedValue(baseBay);

    await service.create({ name: 'Bay A' });

    expect(mockPrisma.bay.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ kind: 'OTHER', sort_order: 0 }),
    });
  });

  it('maps duplicate create to ConflictException', async () => {
    const p2002 = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint',
      {
        code: 'P2002',
        clientVersion: '0',
      },
    );
    mockPrisma.bay.aggregate.mockResolvedValue({ _max: { sort_order: 0 } });
    mockPrisma.bay.create.mockRejectedValue(p2002);

    await expect(service.create({ name: 'Bay A' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('throws not found on update missing bay', async () => {
    mockPrisma.bay.findFirst.mockResolvedValue(null);

    await expect(service.update('missing', { name: 'Bay B' })).rejects.toThrow(
      NotFoundException,
    );
  });

  it('maps duplicate update to ConflictException', async () => {
    mockPrisma.bay.findFirst
      .mockResolvedValueOnce(baseBay)
      .mockResolvedValueOnce({ ...baseBay, is_active: false });
    const p2002 = new Prisma.PrismaClientKnownRequestError(
      'Unique constraint',
      {
        code: 'P2002',
        clientVersion: '0',
      },
    );
    mockPrisma.bay.updateMany.mockRejectedValue(p2002);

    await expect(service.update('bay-1', { name: 'Bay B' })).rejects.toThrow(
      ConflictException,
    );
  });

  it('blocks delete when bay is referenced by workshop orders', async () => {
    mockPrisma.bay.findFirst.mockResolvedValue(baseBay);
    mockPrisma.workshopOrder.count.mockResolvedValue(2);

    await expect(service.remove('bay-1')).rejects.toThrow(ConflictException);
    expect(mockPrisma.bay.update).not.toHaveBeenCalled();
    expect(mockPrisma.bay.delete).not.toHaveBeenCalled();
  });

  it('soft-disables bay on first delete when unreferenced', async () => {
    mockPrisma.bay.findFirst
      .mockResolvedValueOnce(baseBay)
      .mockResolvedValueOnce({ ...baseBay, is_active: false });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.bay.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.remove('bay-1');

    expect(result.isActive).toBe(false);
    expect(mockPrisma.bay.updateMany).toHaveBeenCalledWith({
      where: { id: 'bay-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: { is_active: false },
    });
  });

  it('hard deletes only when already inactive and unreferenced', async () => {
    mockPrisma.bay.findFirst.mockResolvedValue({
      ...baseBay,
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.bay.deleteMany.mockResolvedValue({ count: 1 });

    const result = await service.remove('bay-1');

    expect(result).toEqual({ id: 'bay-1', deleted: true });
    expect(mockPrisma.bay.deleteMany).toHaveBeenCalledWith({
      where: { id: 'bay-1', tenant_id: 'tenant-1', site_id: 'site-1' },
    });
  });

  describe('hard delete of inactive bay', () => {
    beforeEach(() => {
      mockPrisma.bay.findFirst.mockResolvedValue({
        ...baseBay,
        is_active: false,
      });
    });

    it.each([
      ['workshopOrder', 2, '2 workshop orders'],
      ['workshopTask', 3, '3 workshop tasks'],
      ['workshopBookingRequest', 1, '1 booking requests'],
    ] as const)(
      'returns 409 naming the reference kind when %s is referenced',
      async (model, count, message) => {
        mockPrisma[model].count.mockResolvedValue(count);

        const result = service.remove('bay-1');

        await expect(result).rejects.toThrow(ConflictException);
        await expect(result).rejects.toThrow(message);
        expect(mockPrisma.bay.deleteMany).not.toHaveBeenCalled();
      },
    );

    it('counts inside a serializable transaction scoped by tenant', async () => {
      await service.remove('bay-1');

      expect(mockPrisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        { isolationLevel: 'Serializable' },
      );
      expect(mockPrisma.workshopTask.count).toHaveBeenCalledWith({
        where: { bay_id: 'bay-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrisma.workshopBookingRequest.count).toHaveBeenCalledWith({
        where: { bay_id: 'bay-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrisma.bay.deleteMany).toHaveBeenCalledTimes(1);
    });

    it('maps a serialization conflict to 409', async () => {
      mockPrisma.$transaction.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('conflict', {
          code: 'P2034',
          clientVersion: '0',
        }),
      );

      await expect(service.remove('bay-1')).rejects.toThrow(ConflictException);
    });
  });

  describe('getDeactivationImpact (AUT-2136)', () => {
    it('counts open orders on the bay scoped to tenant and site', async () => {
      mockPrisma.bay.findFirst.mockResolvedValue(baseBay);
      mockPrisma.workshopOrder.count.mockResolvedValue(3);

      await expect(service.getDeactivationImpact('bay-1')).resolves.toEqual({
        openOrders: 3,
      });
      expect(mockPrisma.bay.findFirst).toHaveBeenCalledWith({
        where: { id: 'bay-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        select: { id: true },
      });
      expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
        where: {
          bay_id: 'bay-1',
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: { in: ['SCHEDULED', 'INTAKE', 'IN_PROGRESS'] },
        },
      });
    });

    it('reports 404 for a bay of another tenant or site', async () => {
      mockPrisma.bay.findFirst.mockResolvedValue(null);

      await expect(service.getDeactivationImpact('bay-x')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.workshopOrder.count).not.toHaveBeenCalled();
    });
  });
});
