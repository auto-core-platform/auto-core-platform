import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { LaborService } from './labor.service.js';

const mockPrisma = {
  laborOperation: {
    findMany: vi.fn(),
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    count: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  laborFitment: {
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    findMany: vi.fn(),
  },
  vehicle: { findFirst: vi.fn() },
  catalogProviderSettings: { findFirst: vi.fn() },
  catalogOemConcernMake: { findFirst: vi.fn() },
  customer: { findFirst: vi.fn() },
  workshopTaskLineItem: { updateMany: vi.fn(), update: vi.fn() },
  brand: { findMany: vi.fn() },
  vehicleMakeAlias: { findMany: vi.fn() },
  laborCategory: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
  },
  laborRateChange: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    deleteMany: vi.fn(),
    createMany: vi.fn(),
    count: vi.fn(),
  },
  workshopOrder: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
  },
  $transaction: vi.fn(),
};

const mockTenantContextService = {
  getTenantId: vi.fn().mockResolvedValue('tenant-1'),
  getAuthenticatedUser: vi.fn(),
};

const mockSiteContextService = {
  getSiteId: vi.fn().mockResolvedValue('site-1'),
};

const baseOperation = {
  id: 'op-1',
  code: 'OP001',
  description: 'Oil Change',
  standard_aw: 1.5,
  hourly_rate: 100,
  internal_cost: null,
  category_id: null,
  category: null,
  is_active: true,
  fitments: [],
  createdAt: new Date('2024-01-01'),
  updatedAt: new Date('2024-01-01'),
};

describe('LaborService', () => {
  let service: LaborService;

  beforeEach(() => {
    vi.resetAllMocks();
    mockTenantContextService.getTenantId.mockResolvedValue('tenant-1');
    mockPrisma.brand.findMany.mockResolvedValue([]);
    mockPrisma.vehicleMakeAlias.findMany.mockResolvedValue([]);
    (mockPrisma.$transaction as Mock).mockImplementation(
      (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );
    service = new LaborService(
      mockPrisma as unknown as PrismaService,
      mockTenantContextService as unknown as TenantContextService,
      mockSiteContextService as unknown as SiteContextService,
    );
  });

  // ── findAll ───────────────────────────────────────────────────────────

  describe('findAll', () => {
    it('returns paginated operations with default params', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([baseOperation]);
      mockPrisma.laborOperation.count.mockResolvedValue(1);

      const result = await service.findAll({});

      expect(result.meta.total).toBe(1);
      expect(result.meta.page).toBe(1);
      expect(result.meta.limit).toBe(25);
      expect(result.meta.totalPages).toBe(1);
      expect(result.data).toHaveLength(1);
      expect(result.data[0].code).toBe('OP001');
    });

    it('maps Decimal fields to numbers', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([baseOperation]);
      mockPrisma.laborOperation.count.mockResolvedValue(1);

      const result = await service.findAll({});

      expect(typeof result.data[0].standardAw).toBe('number');
      expect(typeof result.data[0].hourlyRate).toBe('number');
    });

    it('matches the search words in any order within the tenant', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([baseOperation]);

      const result = await service.findAll({ search: 'change oil' });

      expect(result.meta.total).toBe(1);
      expect(result.data[0].code).toBe('OP001');
      for (const [args] of mockPrisma.laborOperation.findMany.mock.calls) {
        expect(args.where.tenant_id).toBe('tenant-1');
      }
    });

    it('returns an empty page when nothing matches the search', async () => {
      mockPrisma.laborOperation.findMany
        .mockResolvedValueOnce([baseOperation])
        .mockResolvedValueOnce([]);

      const result = await service.findAll({ search: 'gearbox' });

      expect(result).toEqual({
        data: [],
        meta: { total: 0, page: 1, limit: 25, totalPages: 1 },
      });
    });

    it('applies categoryId filter', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.findAll({ categoryId: 'cat-uuid' });

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ category_id: 'cat-uuid' }),
        }),
      );
    });

    it('applies isActive filter', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.findAll({ isActive: false });

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ is_active: false }),
        }),
      );
    });

    it('respects page and limit params', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(50);

      const result = await service.findAll({ page: 2, limit: 10 });

      expect(result.meta.page).toBe(2);
      expect(result.meta.limit).toBe(10);
      expect(result.meta.totalPages).toBe(5);
      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 10, take: 10 }),
      );
    });
  });

  // ── findOne ───────────────────────────────────────────────────────────

  describe('findOne', () => {
    it('returns a mapped operation by ID', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(baseOperation);

      const result = await service.findOne('op-1');

      expect(result.id).toBe('op-1');
      expect(result.standardAw).toBe(1.5);
      expect(result.hourlyRate).toBe(100);
      expect(result.isActive).toBe(true);
    });

    it('throws NotFoundException when operation not found', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);

      await expect(service.findOne('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ── create ────────────────────────────────────────────────────────────

  describe('create', () => {
    const createDto = {
      code: 'OP001',
      description: 'Oil Change',
      standardAw: 1.5,
      hourlyRate: 100,
    };

    it('creates an operation successfully', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      mockPrisma.laborOperation.create.mockResolvedValue(baseOperation);

      const result = await service.create(createDto);

      expect(result.code).toBe('OP001');
      expect(mockPrisma.laborOperation.create).toHaveBeenCalled();
    });

    it('throws ConflictException on duplicate code (pre-check)', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue({
        id: 'existing',
      });

      await expect(service.create(createDto)).rejects.toThrow(
        ConflictException,
      );
      expect(mockPrisma.laborOperation.create).not.toHaveBeenCalled();
    });

    it('maps Prisma P2002 to ConflictException (concurrent duplicate)', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      const p2002 = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint',
        {
          code: 'P2002',
          clientVersion: '0',
        },
      );
      mockPrisma.laborOperation.create.mockRejectedValue(p2002);

      await expect(service.create(createDto)).rejects.toThrow(
        ConflictException,
      );
    });

    it('validates categoryId exists and is active', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      mockPrisma.laborCategory.findFirst.mockResolvedValue(null);

      await expect(
        service.create({ ...createDto, categoryId: 'cat-uuid' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws BadRequestException when category is inactive', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      mockPrisma.laborCategory.findFirst.mockResolvedValue({
        id: 'cat-uuid',
        is_active: false,
      });

      await expect(
        service.create({ ...createDto, categoryId: 'cat-uuid' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates operation with fitments', async () => {
      const opWithFitments = {
        ...baseOperation,
        fitments: [
          {
            id: 'fit-1',
            make: 'Toyota',
            model: 'Corolla',
            year_from: 2010,
            year_to: 2020,
            engine_code: '1ZZ',
          },
        ],
      };
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      mockPrisma.laborOperation.create.mockResolvedValue(opWithFitments);

      const result = await service.create({
        ...createDto,
        fitments: [
          {
            make: 'Toyota',
            model: 'Corolla',
            yearFrom: 2010,
            yearTo: 2020,
            engineCode: '1ZZ',
          },
        ],
      });

      expect(result.fitments).toHaveLength(1);
      expect(result.fitments[0].make).toBe('Toyota');
    });

    it('creates operation with explicit isActive value', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      mockPrisma.laborOperation.create.mockResolvedValue({
        ...baseOperation,
        is_active: false,
      });

      const result = await service.create({
        ...createDto,
        isActive: false,
      });

      expect(result.isActive).toBe(false);
      expect(mockPrisma.laborOperation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ is_active: false }),
        }),
      );
    });
  });

  // ── update ────────────────────────────────────────────────────────────

  describe('update', () => {
    it('updates operation successfully', async () => {
      mockPrisma.laborOperation.findFirst
        .mockResolvedValueOnce(baseOperation)
        .mockResolvedValueOnce({
          ...baseOperation,
          description: 'Updated Description',
        });
      mockPrisma.laborOperation.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('op-1', {
        description: 'Updated Description',
      });

      expect(result.description).toBe('Updated Description');
    });

    it('throws NotFoundException when operation not found', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);

      await expect(
        service.update('missing', { description: 'New' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when new code is already taken', async () => {
      mockPrisma.laborOperation.findFirst
        .mockResolvedValueOnce(baseOperation) // operation exists
        .mockResolvedValueOnce({ id: 'other-op' }); // code taken

      await expect(service.update('op-1', { code: 'TAKEN' })).rejects.toThrow(
        ConflictException,
      );
    });

    it('does not re-check code uniqueness when code is unchanged', async () => {
      mockPrisma.laborOperation.findFirst
        .mockResolvedValueOnce(baseOperation)
        .mockResolvedValueOnce({
          ...baseOperation,
          description: 'Updated',
        });
      mockPrisma.laborOperation.updateMany.mockResolvedValue({ count: 1 });

      await service.update('op-1', { code: 'OP001', description: 'Updated' });

      expect(mockPrisma.laborOperation.findFirst).toHaveBeenCalledTimes(2);
    });

    it('replaces fitments when fitments array provided', async () => {
      mockPrisma.laborOperation.findFirst
        .mockResolvedValueOnce(baseOperation)
        .mockResolvedValueOnce({
          ...baseOperation,
          fitments: [
            {
              id: 'fit-2',
              make: 'Honda',
              model: 'Civic',
              year_from: null,
              year_to: null,
              engine_code: null,
            },
          ],
        });
      mockPrisma.laborOperation.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.laborFitment.deleteMany.mockResolvedValue({ count: 0 });
      mockPrisma.laborFitment.createMany.mockResolvedValue({ count: 1 });

      const result = await service.update('op-1', {
        fitments: [{ make: 'Honda', model: 'Civic' }],
      });

      expect(result.fitments[0].make).toBe('Honda');
    });

    it('updates is_active when isActive is provided', async () => {
      mockPrisma.laborOperation.findFirst
        .mockResolvedValueOnce(baseOperation)
        .mockResolvedValueOnce({
          ...baseOperation,
          is_active: false,
        });
      mockPrisma.laborOperation.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.update('op-1', { isActive: false });

      expect(result.isActive).toBe(false);
      expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'op-1', tenant_id: 'tenant-1' },
          data: expect.objectContaining({ is_active: false }),
        }),
      );
    });
  });

  // ── softDelete ────────────────────────────────────────────────────────

  describe('softDelete', () => {
    it('sets is_active to false', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(baseOperation);
      mockPrisma.laborOperation.updateMany.mockResolvedValue({ count: 1 });

      const result = await service.softDelete('op-1');

      expect(result.isActive).toBe(false);
      expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'op-1', tenant_id: 'tenant-1' },
          data: { is_active: false },
        }),
      );
    });

    it('throws NotFoundException when operation not found', async () => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);

      await expect(service.softDelete('missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('bulkUpdateRate', () => {
    const rows = [
      { id: 'a', hourly_rate: new Prisma.Decimal(95) },
      { id: 'b', hourly_rate: new Prisma.Decimal(95) },
      { id: 'c', hourly_rate: new Prisma.Decimal(120) },
    ];
    const dayFromNow = (days: number) =>
      siteDay(new Date(Date.now() + days * 86_400_000));

    beforeEach(() => {
      mockPrisma.laborOperation.count.mockResolvedValue(4);
      mockPrisma.laborOperation.findMany.mockResolvedValue(rows);
      mockPrisma.laborCategory.findMany.mockResolvedValue([
        { id: 'cat-1', default_hourly_rate: new Prisma.Decimal(95) },
      ]);
    });

    it('previews the standard rate only and writes nothing (tenant-scoped, active only)', async () => {
      const result = await service.bulkUpdateRate({
        hourlyRate: 105,
        categoryId: 'cat-1',
        includeCategories: true,
        dryRun: true,
      });

      expect(result).toEqual({
        count: 4,
        changedCount: 2,
        skippedFixedPriceCount: 1,
        categoryCount: 1,
        plannedCount: 0,
        validFrom: dayFromNow(0),
        standardRate: 95,
        groups: [
          {
            oldRate: 95,
            newRate: 105,
            operationCount: 2,
            categoryCount: 1,
            selected: true,
          },
          {
            oldRate: 120,
            newRate: 105,
            operationCount: 1,
            categoryCount: 0,
            selected: false,
          },
        ],
        applied: false,
      });
      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            is_active: true,
            category_id: 'cat-1',
            fixed_price_net: null,
          }),
        }),
      );
      expect(mockPrisma.laborCategory.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            id: { in: ['cat-1'] },
          }),
        }),
      );
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('applies today to the selected rates of operations and categories', async () => {
      await service.bulkUpdateRate({
        mode: 'PERCENT',
        percent: 10,
        includeRates: [95, 120],
        includeCategories: true,
      });

      expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: { in: ['a', 'b'] } },
        data: { hourly_rate: new Prisma.Decimal(104.5) },
      });
      expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: { in: ['c'] } },
        data: { hourly_rate: new Prisma.Decimal(132) },
      });
      // One statement per target rate, not one per row.
      expect(mockPrisma.laborOperation.updateMany).toHaveBeenCalledTimes(2);
      expect(mockPrisma.laborCategory.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: { in: ['cat-1'] } },
        data: { default_hourly_rate: new Prisma.Decimal(104.5) },
      });
      expect(mockPrisma.$transaction).toHaveBeenCalledWith(
        expect.any(Function),
        { timeout: 120_000, maxWait: 10_000 },
      );
      expect(mockPrisma.laborRateChange.createMany).not.toHaveBeenCalled();
    });

    it('plans a later start and leaves the current rates alone', async () => {
      const validFrom = dayFromNow(5);
      mockTenantContextService.getAuthenticatedUser.mockReturnValue({
        userId: 'owner-1',
      });
      mockPrisma.laborRateChange.count.mockResolvedValue(0);

      const result = await service.bulkUpdateRate({
        mode: 'AMOUNT',
        amount: 10,
        validFrom,
      });

      expect(result).toMatchObject({
        changedCount: 2,
        validFrom,
        applied: true,
      });
      expect(mockPrisma.laborOperation.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.laborRateChange.createMany).toHaveBeenCalledWith({
        data: ['a', 'b'].map((id) => ({
          tenant_id: 'tenant-1',
          labor_operation_id: id,
          hourly_rate: new Prisma.Decimal(105),
          valid_from: new Date(`${validFrom}T00:00:00.000Z`),
          created_by_user_id: 'owner-1',
        })),
      });
    });

    it('withdraws an earlier plan when the current rate is planned again', async () => {
      const validFrom = dayFromNow(5);
      mockPrisma.laborRateChange.count.mockResolvedValue(2);

      const result = await service.bulkUpdateRate({
        hourlyRate: 95,
        validFrom,
      });

      expect(result).toMatchObject({ changedCount: 0, plannedCount: 2 });
      expect(mockPrisma.laborRateChange.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          valid_from: new Date(`${validFrom}T00:00:00.000Z`),
          labor_operation_id: { in: ['a', 'b'] },
        },
      });
      expect(mockPrisma.laborRateChange.createMany).toHaveBeenCalledWith({
        data: [],
      });
    });

    it('changes only the searched work values and their categories', async () => {
      mockPrisma.laborOperation.findMany
        .mockResolvedValueOnce([
          { id: 'a', code: 'BRK-001', description: 'Brake pads' },
          { id: 'x', code: 'OIL-001', description: 'Oil change' },
        ])
        .mockResolvedValueOnce([{ ...rows[0], category_id: 'cat-brakes' }]);

      await service.bulkUpdateRate({
        hourlyRate: 105,
        search: 'BRK',
        includeCategories: true,
        dryRun: true,
      });

      expect(mockPrisma.laborCategory.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { in: ['cat-brakes'] } }),
        }),
      );
      expect(mockPrisma.laborOperation.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          id: { in: ['a'] },
        }),
      });
    });

    it.each([
      [
        'a start in the past',
        { hourlyRate: 105, validFrom: dayFromNow(-1) },
        'LABOR_BULK_RATE_DATE_PAST',
      ],
      [
        'a result of zero or less',
        { mode: 'AMOUNT' as const, amount: -95 },
        'LABOR_BULK_RATE_NOT_POSITIVE',
      ],
    ])('rejects %s', async (_name, dto, code) => {
      await expect(service.bulkUpdateRate(dto)).rejects.toMatchObject({
        response: { code },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('reports zero operations without error', async () => {
      mockPrisma.laborOperation.count.mockResolvedValue(0);
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);

      await expect(
        service.bulkUpdateRate({ hourlyRate: 105 }),
      ).resolves.toMatchObject({
        count: 0,
        changedCount: 0,
        standardRate: null,
        groups: [],
      });
    });
  });

  // ── search (is_active filter) ─────────────────────────────────────────

  describe('search', () => {
    const vehicle = {
      make: 'Toyota',
      model: 'Corolla',
      year: 2015,
      engine_code: null,
    };

    it('passes is_active: true to the where clause', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({ vehicle });
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.search('oil', 'wo-1');

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ is_active: true }),
        }),
      );
    });

    it('finds operations regardless of fitments (fitment only overrides the time)', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({ vehicle });
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.search('BRK-001', 'wo-1');

      const where = mockPrisma.laborOperation.findMany.mock.calls[0][0].where;
      expect(where.tenant_id).toBeDefined();
      expect(where).not.toHaveProperty('fitments');
    });

    it('limits to the given make and make-less operations (makeBrandId)', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        vehicle: { ...vehicle, make_brand_id: 7 },
      });
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.search('oil', 'wo-1', 9);

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: [{ OR: [{ make_brand_id: 9 }, { make_brand_id: null }] }],
          }),
        }),
      );
    });

    it('defaults the make filter to the vehicle make', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        vehicle: { ...vehicle, make_brand_id: 7 },
      });
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.search('oil', 'wo-1');

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: [{ OR: [{ make_brand_id: 7 }, { make_brand_id: null }] }],
          }),
        }),
      );
    });

    it('applies no make filter without makeBrandId or vehicle make brand', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({ vehicle });
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.search('oil', 'wo-1');

      const call = mockPrisma.laborOperation.findMany.mock.calls[0][0];
      expect(call.where).not.toHaveProperty('AND');
    });

    it('throws BadRequestException when q is empty', async () => {
      await expect(service.search('', 'wo-1')).rejects.toThrow(
        new BadRequestException('q is required'),
      );
    });

    it('throws BadRequestException when q is undefined (AUT-1024 regression)', async () => {
      await expect(service.search(undefined, 'wo-1')).rejects.toThrow(
        new BadRequestException('q is required'),
      );
    });

    it('throws BadRequestException when workshopOrderId is empty', async () => {
      await expect(service.search('oil', '')).rejects.toThrow(
        new BadRequestException('workshopOrderId is required'),
      );
    });

    it('throws BadRequestException when workshopOrderId is undefined (AUT-1024 regression)', async () => {
      await expect(service.search('Brake', undefined)).rejects.toThrow(
        new BadRequestException('workshopOrderId is required'),
      );
    });

    it('throws NotFoundException when workshop order not found', async () => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);

      await expect(service.search('oil', 'wo-missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  // ── resolve (fitment time, price-group rate) ──────────────────────────

  describe('resolve', () => {
    const operation = { id: 'op-1', standard_aw: 1.5, hourly_rate: 100 };
    const vehicle = {
      make: 'Škoda',
      model: 'Octavia',
      year: 2019,
      engine_code: null,
    };
    const fitment = (overrides: Record<string, unknown>) => ({
      id: 'fit-1',
      labor_operation_id: 'op-1',
      make: 'SKODA',
      model: 'octavia',
      year_from: null,
      year_to: null,
      engine_code: null,
      standard_aw: 2.2,
      ...overrides,
    });

    beforeEach(() => {
      mockPrisma.laborOperation.findFirst.mockResolvedValue(operation);
      mockPrisma.laborFitment.findMany.mockResolvedValue([]);
    });

    it('uses the fitment time when make, model and year match', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue(vehicle);
      mockPrisma.laborFitment.findMany.mockResolvedValue([
        fitment({ year_from: 2015, year_to: 2020 }),
      ]);

      const result = await service.resolve('op-1', 'veh-1', undefined);

      expect(result).toEqual({
        standardAw: 2.2,
        standardHours: 0.22,
        hourlyRate: 100,
        timeSource: 'FITMENT',
        rateSource: 'OPERATION',
      });
    });

    it('uses a "VW" fitment time for a vehicle stored as Volkswagen', async () => {
      mockPrisma.brand.findMany.mockResolvedValue([
        { id: 1, name: 'Volkswagen', normalized_name: 'VOLKSWAGEN' },
      ]);
      mockPrisma.vehicleMakeAlias.findMany.mockResolvedValue([
        { alias_normalized: 'VW', brand_id: 1 },
      ]);
      mockPrisma.vehicle.findFirst.mockResolvedValue({
        ...vehicle,
        make: 'Volkswagen',
      });
      mockPrisma.laborFitment.findMany.mockResolvedValue([
        fitment({ make: 'VW', model: vehicle.model }),
      ]);

      const result = await service.resolve('op-1', 'veh-1', undefined);

      expect(result).toMatchObject({ standardAw: 2.2, timeSource: 'FITMENT' });
    });

    it('falls back to the operation time without a matching fitment', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue({
        ...vehicle,
        engine_code: 'OTHER',
      });
      mockPrisma.laborFitment.findMany.mockResolvedValue([
        fitment({ model: 'Fabia' }),
        fitment({ id: 'fit-2', year_from: 2021 }),
        fitment({ id: 'fit-3', engine_code: 'CAXA' }),
      ]);

      const result = await service.resolve('op-1', 'veh-1', undefined);

      expect(result.standardAw).toBe(1.5);
      expect(result.timeSource).toBe('OPERATION');
    });

    it('queries only fitments that carry a standard time, in this tenant', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue(vehicle);

      await service.resolve('op-1', 'veh-1', undefined);

      expect(mockPrisma.laborFitment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            standard_aw: { not: null },
          }),
        }),
      );
    });

    it('prefers the fitment with more set fields and never breaks a tie by id', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue({
        ...vehicle,
        engine_code: 'CAXA',
      });
      mockPrisma.laborFitment.findMany.mockResolvedValue([
        fitment({ id: 'fit-b', standard_aw: 3 }),
        fitment({ id: 'fit-a', standard_aw: 4 }),
        fitment({ id: 'fit-z', engine_code: 'caxa', standard_aw: 5 }),
      ]);

      expect((await service.resolve('op-1', 'veh-1')).standardAw).toBe(5);

      mockPrisma.laborFitment.findMany.mockResolvedValue([
        fitment({ id: 'fit-b', standard_aw: 3 }),
        fitment({ id: 'fit-a', standard_aw: 4 }),
      ]);

      await expect(service.resolve('op-1', 'veh-1')).resolves.toMatchObject({
        standardAw: null,
        standardHours: null,
        timeSource: 'AMBIGUOUS',
        ambiguityReason: 'SEVERAL_TIMES',
        candidates: [
          { fitmentId: 'fit-b', standardAw: 3 },
          { fitmentId: 'fit-a', standardAw: 4 },
        ],
      });
    });

    it("uses the customer's active price group rate", async () => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        labor_price_group: { hourly_rate: 88, is_active: true, rates: [] },
      });

      const result = await service.resolve('op-1', undefined, 'cus-1');

      expect(result).toEqual({
        standardAw: 1.5,
        standardHours: 0.15,
        hourlyRate: 88,
        timeSource: 'OPERATION',
        rateSource: 'PRICE_GROUP',
      });
    });

    it('uses the rate planned for the service date (Jänner vs. Dezember)', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue({
        labor_price_group: {
          hourly_rate: 88,
          is_active: true,
          rates: [{ hourly_rate: 95 }],
        },
      });

      const result = await service.resolve(
        'op-1',
        undefined,
        'cus-1',
        '2027-01-15',
      );

      expect(result.hourlyRate).toBe(95);
      expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cus-1', tenant_id: 'tenant-1' },
          select: {
            labor_price_group: {
              select: expect.objectContaining({
                rates: expect.objectContaining({
                  where: {
                    valid_from: { lte: new Date('2027-01-15T00:00:00.000Z') },
                  },
                }),
              }),
            },
          },
        }),
      );
    });

    it.each([
      ['inactive', { hourly_rate: 88, is_active: false }],
      ['missing', null],
    ])(
      'uses the operation rate when the price group is %s',
      async (_n, group) => {
        mockPrisma.customer.findFirst.mockResolvedValue({
          labor_price_group: group,
        });

        const result = await service.resolve('op-1', undefined, 'cus-1');

        expect(result.hourlyRate).toBe(100);
        expect(result.rateSource).toBe('OPERATION');
      },
    );

    it('equals the operation values without vehicle and customer', async () => {
      const result = await service.resolve('op-1');

      expect(result).toEqual({
        standardAw: 1.5,
        standardHours: 0.15,
        hourlyRate: 100,
        timeSource: 'OPERATION',
        rateSource: 'OPERATION',
      });
      expect(mockPrisma.laborFitment.findMany).not.toHaveBeenCalled();
    });

    it("never reads another tenant's vehicle, customer or operation", async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue(null);
      mockPrisma.customer.findFirst.mockResolvedValue(null);

      await expect(service.resolve('op-1', 'veh-x')).rejects.toThrow(
        NotFoundException,
      );
      await expect(service.resolve('op-1', undefined, 'cus-x')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.vehicle.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'veh-x', tenant_id: 'tenant-1' },
        }),
      );
      expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cus-x', tenant_id: 'tenant-1' },
        }),
      );

      mockPrisma.laborOperation.findFirst.mockResolvedValue(null);
      await expect(service.resolve('op-other')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrisma.laborOperation.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { id: 'op-other', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('never writes stored lines', async () => {
      mockPrisma.vehicle.findFirst.mockResolvedValue(vehicle);
      mockPrisma.customer.findFirst.mockResolvedValue({
        labor_price_group: { hourly_rate: 88, is_active: true, rates: [] },
      });

      await service.resolve('op-1', 'veh-1', 'cus-1');

      expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.workshopTaskLineItem.update).not.toHaveBeenCalled();
      expect(mockPrisma.laborOperation.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('findAll makeBrandId', () => {
    it('limits to the given make and make-less operations', async () => {
      mockPrisma.laborOperation.findMany.mockResolvedValue([]);
      mockPrisma.laborOperation.count.mockResolvedValue(0);

      await service.findAll({ makeBrandId: 4 });

      expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            AND: [{ OR: [{ make_brand_id: 4 }, { make_brand_id: null }] }],
          }),
        }),
      );
    });
  });
});
