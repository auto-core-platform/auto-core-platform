import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { BrandService } from './brand.service.js';
import {
  ConflictError,
  NotFoundError,
} from '../common/errors/application-errors.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

// ---------------------------------------------------------------------------
// Mock the repository at the correct layer. We inject a minimal PrismaService
// and then replace the private `brandRepository` field with our mock so the
// service tests verify error-mapping logic without coupling to Prisma internals.
// ---------------------------------------------------------------------------

const mockRepository = {
  findMany: jest.fn(),
  findManyPaginated: jest.fn(),
  findById: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  delete: jest.fn(),
  count: jest.fn(),
};

// Cross-entity dependency checks use raw PrismaService — these stay as
// Prisma-level mocks intentionally (see C4 boundary rule).
const mockPrisma = {
  brand: {
    findMany: jest.fn(),
    findFirst: jest.fn(),
    findUnique: jest.fn(),
    create: jest.fn(),
    update: jest.fn(),
    delete: jest.fn(),
    count: jest.fn(),
  },
  catalogItem: { count: jest.fn() },
  vendor: { count: jest.fn() },
  marginRule: { count: jest.fn() },
  laborOperation: { count: jest.fn() },
  vehicle: { count: jest.fn() },
  vehicleMakeAlias: { count: jest.fn() },
  catalogOemConcernMake: { count: jest.fn() },
  partsRequisition: { count: jest.fn() },
};

const mockTenantContext = {
  getTenantId: jest.fn().mockResolvedValue('test-tenant-id'),
};

describe('BrandService', () => {
  let service: BrandService;

  beforeEach(() => {
    service = new BrandService(
      mockPrisma as unknown as PrismaService,
      mockTenantContext as unknown as TenantContextService,
    );
    // Replace the private repository with our mock
    (service as any).brandRepository = mockRepository;
    jest.clearAllMocks();
    mockPrisma.brand.findFirst.mockReset();
    mockTenantContext.getTenantId.mockResolvedValue('test-tenant-id');
  });

  it('resolves the brand delegate lazily after construction', async () => {
    const delayedPrisma: {
      brand?: Record<string, jest.Mock>;
      catalogItem: { count: jest.Mock };
      vendor: { count: jest.Mock };
    } = {
      brand: undefined,
      catalogItem: { count: jest.fn() },
      vendor: { count: jest.fn() },
    };

    const delayedService = new BrandService(
      delayedPrisma as unknown as PrismaService,
      mockTenantContext as unknown as TenantContextService,
    );

    delayedPrisma.brand = {
      findMany: jest.fn().mockResolvedValue([{ id: 1, name: 'Audi' }]),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
      count: jest.fn(),
    };

    const result = await delayedService.findAll();

    expect(result.data).toEqual([{ id: 1, name: 'Audi' }]);
  });

  // ── findAll ───────────────────────────────────────────────────────────

  describe('findAll', () => {
    it('returns all brands wrapped in PaginatedResult when no pagination params', async () => {
      const mockBrands = [{ id: 1, name: 'Toyota' }];
      mockRepository.findMany.mockResolvedValue(mockBrands);

      const result = await service.findAll();

      expect(result).toEqual({
        data: mockBrands,
        meta: { total: 1, page: 1, limit: 1, totalPages: 1 },
      });
      expect(mockRepository.findMany).toHaveBeenCalledWith({
        where: { tenant_id: 'test-tenant-id', isActive: true },
        orderBy: { name: 'asc' },
      });
    });

    it('delegates to findManyPaginated when page is provided', async () => {
      const paginatedResponse = {
        data: [{ id: 1, name: 'Toyota' }],
        meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
      };
      mockRepository.findManyPaginated.mockResolvedValue(paginatedResponse);

      const result = await service.findAll({ page: 1, limit: 10 });

      expect(result).toEqual(paginatedResponse);
      expect(mockRepository.findManyPaginated).toHaveBeenCalledWith({
        where: { tenant_id: 'test-tenant-id', isActive: true },
        orderBy: { name: 'asc' },
        page: 1,
        limit: 10,
      });
    });

    it('passes isVehicleMake filter correctly', async () => {
      mockRepository.findMany.mockResolvedValue([]);

      await service.findAll({ isVehicleMake: true });

      expect(mockRepository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'test-tenant-id',
            isActive: true,
            isVehicleMake: true,
          },
        }),
      );
    });

    it('passes isPartManufacturer filter correctly', async () => {
      mockRepository.findMany.mockResolvedValue([]);

      await service.findAll({ isPartManufacturer: false });

      expect(mockRepository.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'test-tenant-id',
            isActive: true,
            isPartManufacturer: false,
          },
        }),
      );
    });

    it('hides inactive brands from pickers by default and shows them for settings', async () => {
      mockRepository.findMany.mockResolvedValue([]);

      await service.findAll();
      await service.findAll({ includeInactive: true });

      expect(mockRepository.findMany).toHaveBeenNthCalledWith(1, {
        where: { tenant_id: 'test-tenant-id', isActive: true },
        orderBy: { name: 'asc' },
      });
      expect(mockRepository.findMany).toHaveBeenNthCalledWith(2, {
        where: { tenant_id: 'test-tenant-id' },
        orderBy: { name: 'asc' },
      });
    });

    it('returns empty array wrapped in PaginatedResult', async () => {
      mockRepository.findMany.mockResolvedValue([]);

      const result = await service.findAll();

      expect(result).toEqual({
        data: [],
        meta: { total: 0, page: 1, limit: 0, totalPages: 1 },
      });
    });
  });

  // ── findOne ───────────────────────────────────────────────────────────

  describe('findOne', () => {
    it('returns a brand if found', async () => {
      const mockBrand = { id: 1, name: 'Toyota', tenant_id: 'test-tenant-id' };
      mockPrisma.brand.findFirst.mockResolvedValue(mockBrand);

      const result = await service.findOne(1);

      expect(result).toEqual(mockBrand);
      expect(mockPrisma.brand.findFirst).toHaveBeenCalledWith({
        where: { id: 1, tenant_id: 'test-tenant-id' },
      });
    });

    it('throws NotFoundException if not found', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue(null);

      await expect(service.findOne(999)).rejects.toThrow(NotFoundException);
    });

    it('rethrows unknown errors without mapping', async () => {
      const unknownError = new Error('Connection timed out');
      mockPrisma.brand.findFirst.mockRejectedValue(unknownError);

      await expect(service.findOne(1)).rejects.toThrow('Connection timed out');
    });
  });

  // ── create ────────────────────────────────────────────────────────────

  describe('create', () => {
    it('creates a brand successfully', async () => {
      const dto = {
        name: 'Toyota',
        isVehicleMake: true,
        isPartManufacturer: false,
      };
      const mockBrand = { id: 1, ...dto };
      mockRepository.create.mockResolvedValue(mockBrand);

      const result = await service.create(dto);

      expect(result).toEqual(mockBrand);
      expect(mockRepository.create).toHaveBeenCalledWith({
        ...dto,
        normalized_name: 'TOYOTA',
        tenant_id: 'test-tenant-id',
      });
    });

    it('persists the exact normalized name key when creating a brand', async () => {
      const dto = {
        name: 'Citroën SA',
        isVehicleMake: true,
        isPartManufacturer: true,
      };
      const mockBrand = {
        id: 1,
        ...dto,
        normalized_name: 'CITROENSA',
      };
      mockRepository.create.mockResolvedValue(mockBrand);

      await expect(service.create(dto)).resolves.toEqual(mockBrand);

      expect(mockRepository.create).toHaveBeenCalledWith({
        ...dto,
        normalized_name: 'CITROENSA',
        tenant_id: 'test-tenant-id',
      });
    });

    it.each(['---', '   ', ''])(
      'rejects name %j without letters or digits and does not write',
      async (name) => {
        await expect(
          service.create({
            name,
            isVehicleMake: true,
            isPartManufacturer: false,
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockRepository.create).not.toHaveBeenCalled();
      },
    );

    it('throws BadRequestException if neither type is true', async () => {
      const dto = {
        name: 'Toyota',
        isVehicleMake: false,
        isPartManufacturer: false,
      };

      await expect(service.create(dto)).rejects.toThrow(BadRequestException);
      // Repository should NOT be called if validation fails
      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('maps ConflictError to ConflictException on duplicate name', async () => {
      const dto = {
        name: 'Toyota',
        isVehicleMake: true,
        isPartManufacturer: false,
      };
      mockRepository.create.mockRejectedValue(
        new ConflictError('Unique constraint violated on: name', 'name'),
      );

      await expect(service.create(dto)).rejects.toThrow(ConflictException);
    });
  });

  describe('duplicate names (AUT-2149)', () => {
    const dto = {
      name: '  cupra ',
      isVehicleMake: true,
      isPartManufacturer: false,
    };

    it('names the existing brand when creating a duplicate', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({ name: 'Cupra' });

      await expect(service.create(dto)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'BRAND_NAME_EXISTS',
          existingName: 'Cupra',
        }),
      });
      expect(mockPrisma.brand.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: 'test-tenant-id',
          normalized_name: 'CUPRA',
        },
        select: { name: true },
      });
      expect(mockRepository.create).not.toHaveBeenCalled();
    });

    it('names the other brand when a rename collides, ignoring the brand itself', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce({ id: 2, tenant_id: 'test-tenant-id' })
        .mockResolvedValueOnce({ name: 'Cupra' });

      await expect(service.update(2, { name: 'cupra' })).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'BRAND_NAME_EXISTS',
          existingName: 'Cupra',
        }),
      });
      expect(mockPrisma.brand.findFirst).toHaveBeenLastCalledWith({
        where: {
          tenant_id: 'test-tenant-id',
          normalized_name: 'CUPRA',
          id: { not: 2 },
        },
        select: { name: true },
      });
      expect(mockRepository.update).not.toHaveBeenCalled();
    });
  });

  // ── update ────────────────────────────────────────────────────────────

  describe('update', () => {
    it('updates a brand successfully (name only, no flag validation)', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce({
          id: 1,
          name: 'Toyota',
          isVehicleMake: true,
          tenant_id: 'test-tenant-id',
        })
        .mockResolvedValueOnce(null);
      const dto = { name: 'Toyota Updated' };
      const mockBrand = { id: 1, name: 'Toyota Updated', isVehicleMake: true };
      mockRepository.update.mockResolvedValue(mockBrand);

      const result = await service.update(1, dto);

      expect(result).toEqual(mockBrand);
      // findFirst should be called for finding the brand before update
      expect(mockPrisma.brand.findFirst).toHaveBeenCalledWith({
        where: { id: 1, tenant_id: 'test-tenant-id' },
      });
    });

    it.each(['---', '   ', ''])(
      'rejects renaming to %j (empty normalized key) and does not write',
      async (name) => {
        mockPrisma.brand.findFirst.mockResolvedValue({
          id: 1,
          name: 'Toyota',
          isVehicleMake: true,
          tenant_id: 'test-tenant-id',
        });

        await expect(service.update(1, { name })).rejects.toThrow(
          BadRequestException,
        );
        expect(mockRepository.update).not.toHaveBeenCalled();
      },
    );

    it('persists the exact normalized name key when renaming a brand', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce({
          id: 1,
          name: 'Citroen',
          isVehicleMake: true,
          isPartManufacturer: true,
          tenant_id: 'test-tenant-id',
        })
        .mockResolvedValueOnce(null);
      const dto = { name: 'Citroën SA' };
      mockRepository.update.mockResolvedValue({
        id: 1,
        name: dto.name,
        normalized_name: 'CITROENSA',
      });

      await expect(service.update(1, dto)).resolves.toMatchObject({
        normalized_name: 'CITROENSA',
      });

      expect(mockRepository.update).toHaveBeenCalledWith(1, {
        name: dto.name,
        normalized_name: 'CITROENSA',
      });
    });

    it('updates logoUrl only without triggering flag validation', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        name: 'Toyota',
        isVehicleMake: true,
        tenant_id: 'test-tenant-id',
      });
      const dto = { logoUrl: 'https://example.com/logo.png' };
      const mockBrand = {
        id: 1,
        name: 'Toyota',
        logoUrl: 'https://example.com/logo.png',
      };
      mockRepository.update.mockResolvedValue(mockBrand);

      const result = await service.update(1, dto);

      expect(result).toEqual(mockBrand);
      expect(mockPrisma.brand.findFirst).toHaveBeenCalledWith({
        where: { id: 1, tenant_id: 'test-tenant-id' },
      });
    });

    it('validates flags if isVehicleMake is being set to false (last remaining flag)', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        isVehicleMake: true,
        isPartManufacturer: false,
        tenant_id: 'test-tenant-id',
      });

      await expect(service.update(1, { isVehicleMake: false })).rejects.toThrow(
        BadRequestException,
      );
    });

    it('allows update when at least one flag remains true', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        isVehicleMake: true,
        isPartManufacturer: true,
        tenant_id: 'test-tenant-id',
      });
      mockRepository.update.mockResolvedValue({
        id: 1,
        isVehicleMake: false,
        isPartManufacturer: true,
      });

      const result = await service.update(1, { isVehicleMake: false });

      expect(result.isPartManufacturer).toBe(true);
    });

    it('throws NotFoundException if update target missing', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue(null);

      await expect(service.update(999, { name: 'New' })).rejects.toThrow(
        NotFoundException,
      );
    });

    it('maps ConflictError to ConflictException', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce({
          id: 1,
          tenant_id: 'test-tenant-id',
          isVehicleMake: true,
          isPartManufacturer: false,
        })
        .mockResolvedValueOnce(null);
      mockRepository.update.mockRejectedValue(
        new ConflictError('Unique constraint violated on: name', 'name'),
      );

      await expect(service.update(1, { name: 'Existing' })).rejects.toThrow(
        ConflictException,
      );
    });
  });

  // ── remove ────────────────────────────────────────────────────────────

  describe('remove', () => {
    it('deletes successfully if no dependencies', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        tenant_id: 'test-tenant-id',
      });
      mockPrisma.catalogItem.count.mockResolvedValue(0);
      mockPrisma.vendor.count.mockResolvedValue(0);
      for (const d of [
        'marginRule',
        'laborOperation',
        'vehicle',
        'vehicleMakeAlias',
        'catalogOemConcernMake',
        'partsRequisition',
      ] as const) {
        mockPrisma[d].count.mockResolvedValue(0);
      }
      mockRepository.delete.mockResolvedValue({ id: 1 });

      await service.remove(1);

      expect(mockRepository.delete).toHaveBeenCalledWith(1);
    });

    it('throws ConflictException if catalog items linked', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        tenant_id: 'test-tenant-id',
      });
      mockPrisma.catalogItem.count.mockResolvedValue(5);

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      // Repository delete should NOT be called
      expect(mockRepository.delete).not.toHaveBeenCalled();
    });

    it('names the brand, the count and the kind of the blocking records', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        name: 'Audi',
        tenant_id: 'test-tenant-id',
      });
      mockPrisma.catalogItem.count.mockResolvedValue(4);

      await expect(service.remove(1)).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'BRAND_IN_USE_CATALOG_ITEMS',
          brandName: 'Audi',
          count: '4',
        }),
      });
    });

    it('throws ConflictException if vendors linked', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        tenant_id: 'test-tenant-id',
      });
      mockPrisma.catalogItem.count.mockResolvedValue(0);
      mockPrisma.vendor.count.mockResolvedValue(2);

      await expect(service.remove(1)).rejects.toThrow(ConflictException);
      expect(mockRepository.delete).not.toHaveBeenCalled();
    });

    it.each([
      ['marginRule', 'brand_id'],
      ['laborOperation', 'make_brand_id'],
      ['vehicle', 'make_brand_id'],
      ['vehicleMakeAlias', 'brand_id'],
      ['catalogOemConcernMake', 'brand_id'],
      ['partsRequisition', 'vehicle_make_brand_id'],
    ] as const)(
      'throws ConflictException if %s rows reference the brand',
      async (delegate, column) => {
        mockPrisma.brand.findFirst.mockResolvedValue({
          id: 1,
          tenant_id: 'test-tenant-id',
        });
        mockPrisma.catalogItem.count.mockResolvedValue(0);
        mockPrisma.vendor.count.mockResolvedValue(0);
        for (const d of [
          'marginRule',
          'laborOperation',
          'vehicle',
          'vehicleMakeAlias',
          'catalogOemConcernMake',
          'partsRequisition',
        ] as const) {
          mockPrisma[d].count.mockResolvedValue(d === delegate ? 3 : 0);
        }

        await expect(service.remove(1)).rejects.toThrow(ConflictException);
        expect(mockPrisma[delegate].count).toHaveBeenCalledWith({
          where: { [column]: 1, tenant_id: 'test-tenant-id' },
        });
        expect(mockRepository.delete).not.toHaveBeenCalled();
      },
    );

    it('maps repository ConflictError to a generic ConflictException', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue({
        id: 1,
        tenant_id: 'test-tenant-id',
      });
      mockPrisma.catalogItem.count.mockResolvedValue(0);
      mockPrisma.vendor.count.mockResolvedValue(0);
      for (const d of [
        'marginRule',
        'laborOperation',
        'vehicle',
        'vehicleMakeAlias',
        'catalogOemConcernMake',
        'partsRequisition',
      ] as const) {
        mockPrisma[d].count.mockResolvedValue(0);
      }
      mockRepository.delete.mockRejectedValue(
        new ConflictError('Foreign key constraint failed on: fk_secret_name'),
      );

      const promise = service.remove(1);
      await expect(promise).rejects.toThrow(ConflictException);
      await expect(promise).rejects.toThrow(
        'Cannot delete brand because it is still referenced',
      );
      await expect(promise).rejects.not.toThrow(/fk_secret_name/);
    });

    it('throws NotFoundException if delete target missing', async () => {
      mockPrisma.brand.findFirst.mockResolvedValue(null);

      await expect(service.remove(1)).rejects.toThrow(NotFoundException);
    });
  });
  // ── merge (AUT-2150) ──────────────────────────────────────────────────

  describe('merge', () => {
    const source = {
      id: 1,
      name: 'Skoda',
      normalized_name: 'skoda',
      isVehicleMake: true,
      isPartManufacturer: false,
    };
    const target = {
      id: 2,
      name: 'Škoda',
      normalized_name: 'skoda2',
      isVehicleMake: false,
      isPartManufacturer: true,
    };

    function mockTx() {
      const upd = () => ({
        updateMany: jest.fn().mockResolvedValue({ count: 3 }),
      });
      const tx = {
        vendor: {
          findMany: jest.fn().mockResolvedValue([{ id: 'v1' }]),
          update: jest.fn(),
        },
        catalogItem: upd(),
        marginRule: upd(),
        laborOperation: upd(),
        laborPackage: upd(),
        vehicle: upd(),
        vehicleMakeAlias: {
          ...upd(),
          upsert: jest.fn(),
        },
        partsRequisition: upd(),
        vehicleOrder: upd(),
        catalogOemConcernMake: {
          count: jest.fn().mockResolvedValue(0),
          deleteMany: jest.fn(),
          updateMany: jest.fn(),
        },
        costBearerPayer: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { cost_bearer: 'WARRANTY', legal_entity_id: null },
            ]),
          deleteMany: jest.fn(),
          updateMany: jest.fn(),
        },
        brand: {
          delete: jest.fn(),
          update: jest.fn().mockResolvedValue({ id: 2 }),
        },
      };
      (mockPrisma as any).$transaction = jest.fn((fn: any) => fn(tx));
      return tx;
    }

    it('moves all links, keeps the old name as alias and deletes the old brand', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce(target);
      const tx = mockTx();

      await service.merge(1, 2);

      const relations: Array<[keyof typeof tx, string]> = [
        ['catalogItem', 'brand_id'],
        ['marginRule', 'brand_id'],
        ['laborOperation', 'make_brand_id'],
        ['laborPackage', 'make_brand_id'],
        ['vehicle', 'make_brand_id'],
        ['vehicleMakeAlias', 'brand_id'],
        ['partsRequisition', 'vehicle_make_brand_id'],
        ['vehicleOrder', 'make_brand_id'],
        ['catalogOemConcernMake', 'brand_id'],
        ['costBearerPayer', 'brand_id'],
      ];
      for (const [relation, column] of relations) {
        expect((tx[relation] as any).updateMany).toHaveBeenCalledWith({
          where: { tenant_id: 'test-tenant-id', [column]: 1 },
          data: { [column]: 2 },
        });
      }
      expect(tx.vendor.update).toHaveBeenCalledWith({
        where: { id: 'v1' },
        data: {
          supportedBrands: { connect: { id: 2 }, disconnect: { id: 1 } },
        },
      });
      expect(tx.vehicleMakeAlias.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: {
            tenant_id: 'test-tenant-id',
            alias_normalized: 'skoda',
            brand_id: 2,
          },
        }),
      );
      expect(tx.brand.delete).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(tx.brand.update).toHaveBeenCalledWith({
        where: { id: 2 },
        data: { isVehicleMake: true, isPartManufacturer: true },
      });
    });

    it('drops source rows that collide with a target payer or OEM concern', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce(target);
      const tx = mockTx();
      tx.catalogOemConcernMake.count.mockResolvedValue(1);

      await service.merge(1, 2);

      expect(tx.catalogOemConcernMake.deleteMany).toHaveBeenCalledWith({
        where: { tenant_id: 'test-tenant-id', brand_id: 1 },
      });
      expect(tx.catalogOemConcernMake.updateMany).not.toHaveBeenCalled();
      expect(tx.costBearerPayer.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'test-tenant-id',
          brand_id: 1,
          OR: [{ cost_bearer: 'WARRANTY', legal_entity_id: null }],
        },
      });
    });

    it('rejects merging a brand into itself', async () => {
      await expect(service.merge(1, 1)).rejects.toThrow(BadRequestException);
    });

    it('throws NotFoundException when the target does not exist', async () => {
      mockPrisma.brand.findFirst
        .mockResolvedValueOnce(source)
        .mockResolvedValueOnce(null);

      await expect(service.merge(1, 99)).rejects.toThrow(NotFoundException);
    });
  });
});
