import { Test, TestingModule } from '@nestjs/testing';
import { Prisma } from '@prisma/client';
import { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';
import { InventoryService } from './inventory.service.js';
import { AtpService } from './atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { ConflictException, NotFoundException } from '@nestjs/common';

const termMatch = (term: string) => ({
  OR: [
    { name: { contains: term, mode: 'insensitive' } },
    { sku: { contains: term, mode: 'insensitive' } },
    { brand: { name: { contains: term, mode: 'insensitive' } } },
  ],
});

describe('InventoryService', () => {
  let service: InventoryService;
  let prisma: PrismaService;

  const mockPrismaService = {
    catalogItem: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    inventoryStock: { findMany: jest.fn() },
    inventoryTransaction: { groupBy: jest.fn() },
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryService,
        AtpService,
        { provide: ScopeContextSnapshotService, useValue: {} },
        { provide: PrismaService, useValue: mockPrismaService },
        {
          provide: TenantContextService,
          useValue: { getTenantId: jest.fn().mockResolvedValue('tenant-1') },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: jest.fn().mockResolvedValue('site-1') },
        },
      ],
    }).compile();

    service = module.get<InventoryService>(InventoryService);
    prisma = module.get<PrismaService>(PrismaService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('findStockByLocation', () => {
    it('lists every bin with stock, scoped by tenant and site, in two queries', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        id: 'item-1',
      });
      mockPrismaService.inventoryStock.findMany.mockResolvedValue([
        {
          location_id: 'loc-1',
          location: { code: 'WH-VIE-01-A01', name: 'A01' },
          quantity_on_hand: new Prisma.Decimal(3),
          quantity_reserved: new Prisma.Decimal(1),
        },
        {
          location_id: 'loc-2',
          location: { code: 'WH-VIE-01-A02', name: 'A02' },
          quantity_on_hand: new Prisma.Decimal(10),
          quantity_reserved: new Prisma.Decimal(0),
        },
      ]);
      mockPrismaService.inventoryTransaction.groupBy.mockResolvedValue([
        {
          location_id: 'loc-1',
          _max: { createdAt: new Date('2026-12-01T10:00:00Z') },
        },
      ]);

      const result = await service.findStockByLocation('item-1');

      expect(result).toEqual([
        {
          location_id: 'loc-1',
          location_code: 'WH-VIE-01-A01',
          location_name: 'A01',
          quantity_on_hand: 3,
          quantity_reserved: 1,
          last_movement_at: '2026-12-01T10:00:00.000Z',
        },
        {
          location_id: 'loc-2',
          location_code: 'WH-VIE-01-A02',
          location_name: 'A02',
          quantity_on_hand: 10,
          quantity_reserved: 0,
          last_movement_at: null,
        },
      ]);
      expect(mockPrismaService.inventoryStock.findMany).toHaveBeenCalledTimes(
        1,
      );
      expect(
        mockPrismaService.inventoryStock.findMany.mock.calls[0][0].where,
      ).toMatchObject({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        catalog_item_id: 'item-1',
      });
      expect(
        mockPrismaService.inventoryTransaction.groupBy,
      ).toHaveBeenCalledTimes(1);
    });

    it('returns an empty list when no bin holds stock', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        id: 'item-1',
      });
      mockPrismaService.inventoryStock.findMany.mockResolvedValue([]);
      mockPrismaService.inventoryTransaction.groupBy.mockResolvedValue([]);
      await expect(service.findStockByLocation('item-1')).resolves.toEqual([]);
    });

    it('throws NotFound for an item of another tenant', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue(null);
      await expect(service.findStockByLocation('x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('checkAvailability', () => {
    it('should return stock for a part that is not superseded', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        sku: 'PART-A',
        name: 'Brake Pad',
        brand: { name: 'Bosch' },
        stocks: [
          {
            quantity_on_hand: 10,
            quantity_reserved: 2,
            location: { site_id: 'site-1', type: 'bin' },
          },
        ],
        superseded_by: null,
      });

      const result = await service.checkAvailability('PART-A');

      expect(result).toEqual({
        sku: 'PART-A',
        name: 'Brake Pad',
        brand: 'Bosch',
        quantity_on_hand: 10,
        quantity_reserved: 2,
        quantity_available: 8,
        is_superseded: false,
      });
    });

    it('should recursively follow supersessions', async () => {
      const partA = {
        sku: 'PART-A',
        superseded_by: { sku: 'PART-B' },
      };
      const partB = {
        sku: 'PART-B',
        name: 'New Brake Pad',
        brand: { name: 'Bosch' },
        stocks: [
          {
            quantity_on_hand: 5,
            quantity_reserved: 1,
            location: { site_id: 'site-1', type: 'bin' },
          },
        ],
        superseded_by: null,
      };

      mockPrismaService.catalogItem.findFirst
        .mockResolvedValueOnce(partA)
        .mockResolvedValueOnce(partB);

      const result = await service.checkAvailability('PART-A');

      expect(result).toEqual({
        sku: 'PART-B',
        name: 'New Brake Pad',
        brand: 'Bosch',
        quantity_on_hand: 5,
        quantity_reserved: 1,
        quantity_available: 4,
        original_sku: 'PART-A',
        suggested_sku: 'PART-B',
        is_superseded: true,
      });
    });

    it('should throw NotFoundException if SKU does not exist', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue(null);

      await expect(service.checkAvailability('UNKNOWN')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should exclude staging totes from availability totals', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        sku: 'PART-TOTE',
        name: 'Brake Pad',
        brand: { name: 'Bosch' },
        defaultLocations: [],
        stocks: [
          {
            quantity_on_hand: new Prisma.Decimal('2.5'),
            quantity_reserved: new Prisma.Decimal('1.5'),
            location: { site_id: 'site-1', type: 'bin' },
          },
          {
            quantity_on_hand: new Prisma.Decimal('100'),
            quantity_reserved: new Prisma.Decimal('0'),
            location: { site_id: 'site-1', type: 'staging_tote' },
          },
        ],
        superseded_by: null,
      });

      await expect(
        service.checkAvailability('PART-TOTE'),
      ).resolves.toMatchObject({
        quantity_on_hand: 2.5,
        quantity_reserved: 1.5,
        quantity_available: 1,
      });
    });
  });

  describe('findAll', () => {
    it('should return paginated items with meta data', async () => {
      const mockItems = [
        {
          id: '1',
          sku: 'SKU-1',
          name: 'Item 1',
          brand: { name: 'Brand 1' },
          brand_id: 1,
          retail_price: 100,
          cost_price: 40,
          defaultLocations: [],
          stocks: [
            {
              quantity_on_hand: 10,
              quantity_reserved: 2,
              location: { name: 'Loc 1', site_id: 'site-1', type: 'bin' },
            },
          ],
          superseded_by: null,
          revision: BigInt(10),
        },
        {
          id: '2',
          sku: 'SKU-2',
          name: 'Item 2',
          brand: { name: 'Brand 2' },
          brand_id: 2,
          retail_price: 200,
          defaultLocations: [],
          stocks: [],
          superseded_by: { id: '3' },
          revision: BigInt(20),
        },
      ];
      (prisma.catalogItem.findMany as jest.Mock).mockResolvedValue(mockItems);
      (prisma.catalogItem.count as jest.Mock).mockResolvedValue(2);

      const result = await service.findAll({ page: 1, limit: 10 });

      expect(result).toEqual({
        data: [
          {
            id: '1',
            sku: 'SKU-1',
            name: 'Item 1',
            brand: 'Brand 1',
            brand_id: 1,
            price: 100,
            cost_price: 40,
            vendor_costs: [],
            status: 'IN_STOCK',
            quantity_available: 8,
            warehouse_location: 'Loc 1',
            revision: 10,
            default_location: null,
          },
          {
            id: '2',
            sku: 'SKU-2',
            name: 'Item 2',
            brand: 'Brand 2',
            brand_id: 2,
            price: 200,
            cost_price: null,
            vendor_costs: [],
            status: 'SUPERSEDED',
            quantity_available: 0,
            warehouse_location: 'N/A',
            revision: 20,
            default_location: null,
          },
        ],
        meta: {
          total: 2,
          page: 1,
          pageSize: 10,
          pageCount: 1,
        },
      });
      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ skip: 0, take: 10 }),
      );
    });

    it('should support fuzzy search across name, sku, and brand', async () => {
      const search = 'bosch';
      await service.findAll({ page: 1, limit: 10, search });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            AND: [termMatch('bosch')],
          },
        }),
      );
    });

    it.each(['Mahle Oil', 'Oil Filter Mahle', 'Bosch Wiper'])(
      'should require every word of "%s" to match sku, name or brand',
      async (search) => {
        await service.findAll({ page: 1, limit: 10, search });

        expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              tenant_id: 'tenant-1',
              AND: search.split(' ').map(termMatch),
            },
          }),
        );
      },
    );

    it('should ignore a blank search', async () => {
      await service.findAll({ page: 1, limit: 10, search: '   ' });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenant_id: 'tenant-1' } }),
      );
    });

    it('should order the list by the requested sortable catalog column', async () => {
      await service.findAll({
        page: 1,
        limit: 10,
        sortField: 'price',
        sortDirection: 'desc',
      });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [{ retail_price: 'desc' }, { id: 'asc' }],
        }),
      );
    });

    it('should leave the list unordered when the requested column is derived', async () => {
      await service.findAll({
        page: 1,
        limit: 10,
        sortField: 'status',
        sortDirection: 'asc',
      });

      const [queryArgs] = (prisma.catalogItem.findMany as jest.Mock).mock
        .calls[0];
      expect(queryArgs.orderBy).toBeUndefined();
    });

    it('should filter by location', async () => {
      const location = '11111111-1111-4111-8111-111111111111';
      await service.findAll({ page: 1, limit: 10, location });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            stocks: {
              some: {
                tenant_id: 'tenant-1',
                location: {
                  tenant_id: 'tenant-1',
                  site_id: 'site-1',
                  type: { notIn: ['staging_tote', 'in_transit'] },
                  OR: [
                    { id: location },
                    { parent: { id: location } },
                    { parent: { parent: { id: location } } },
                    { parent: { parent: { parent: { id: location } } } },
                    {
                      parent: {
                        parent: { parent: { parent: { id: location } } },
                      },
                    },
                  ],
                },
              },
            },
          },
          include: expect.objectContaining({
            stocks: expect.objectContaining({
              include: expect.objectContaining({
                location: true,
              }),
            }),
          }),
        }),
      );
    });

    it('should return empty data for out of range page', async () => {
      (prisma.catalogItem.findMany as jest.Mock).mockResolvedValue([]);
      (prisma.catalogItem.count as jest.Mock).mockResolvedValue(10);

      const result = await service.findAll({ page: 5, limit: 10 });

      expect(result.data).toEqual([]);
      expect(result.meta.page).toBe(5);
      expect(result.meta.total).toBe(10);
      expect(result.meta.pageCount).toBe(1);
    });
  });
  describe('createItem (AUT-1459)', () => {
    const input = {
      sku: 'OF-1007-MAH',
      name: 'Dublette',
      cost_price: 10,
      retail_price: 20,
    };

    it('answers a taken SKU with INVENTORY_ITEM_SKU_EXISTS and the existing item', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        id: 'item-42',
        sku: 'OF-1007-MAH',
      });

      const error = await service.createItem(input).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVENTORY_ITEM_SKU_EXISTS',
        sku: 'OF-1007-MAH',
        itemId: 'item-42',
      });
      expect(mockPrismaService.catalogItem.create).not.toHaveBeenCalled();
    });

    it('maps a racing unique violation to the same code', async () => {
      mockPrismaService.catalogItem.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'item-42', sku: 'OF-1007-MAH' });
      mockPrismaService.catalogItem.create.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('dup', {
          code: 'P2002',
          clientVersion: 'x',
        }),
      );

      await expect(service.createItem(input)).rejects.toMatchObject({
        response: { code: 'INVENTORY_ITEM_SKU_EXISTS', itemId: 'item-42' },
      });
    });

    it('creates the item when the SKU is free', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue(null);
      mockPrismaService.catalogItem.create.mockResolvedValue({
        id: 'item-new',
        sku: 'OF-1007-MAH',
        name: 'Dublette',
        cost_price: 10,
        retail_price: 20,
        unit: 'pcs',
      });

      await service.createItem(input);

      expect(mockPrismaService.catalogItem.create).toHaveBeenCalledTimes(1);
    });
  });

  describe('findBySku (AUT-1459)', () => {
    it('returns the holder of an exact SKU, or null', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce({
        id: 'item-42',
        sku: 'A',
      });
      await expect(service.findBySku('A')).resolves.toEqual({
        id: 'item-42',
        sku: 'A',
      });
      expect(mockPrismaService.catalogItem.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tenant_id: 'tenant-1', sku: 'A' } }),
      );
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce(null);
      await expect(service.findBySku('B')).resolves.toBeNull();
    });
  });
});
