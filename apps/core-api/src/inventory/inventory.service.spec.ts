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
    { sku_search: { contains: term, mode: 'insensitive' } },
    { brand: { name: { contains: term, mode: 'insensitive' } } },
  ],
});

/** Deactivated parts without stock are left out (AUT-3143). */
const visible = {
  OR: [
    { deactivated_at: null },
    {
      stocks: {
        some: { tenant_id: 'tenant-1', quantity_on_hand: { gt: 0 } },
      },
    },
  ],
};

/** Every word must match; the whole input may instead be an exact EAN or a normalised OEM number (AUT-1448). */
const wordsOrCode = (search: string) => ({
  tenant_id: 'tenant-1',
  OR: [
    { AND: search.split(' ').map(termMatch) },
    { ean: search },
    { oem_normalized: { has: search.toUpperCase().replace(/[^A-Z0-9]/g, '') } },
  ],
  AND: [visible],
});

describe('InventoryService', () => {
  let service: InventoryService;
  let prisma: PrismaService;

  const mockPrismaService = {
    catalogItem: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
    },
    brand: { findFirst: jest.fn() },
    revenueGroup: { findFirst: jest.fn() },
    stockTransferReservation: { findMany: jest.fn().mockResolvedValue([]) },
    inventoryStock: { findMany: jest.fn(), findFirst: jest.fn() },
    storageLocation: { findMany: jest.fn().mockResolvedValue([]) },
    site: { findFirst: jest.fn(), findMany: jest.fn() },
    siteMembership: { findMany: jest.fn() },
    inventoryTransaction: { groupBy: jest.fn(), findFirst: jest.fn() },
    purchaseOrderItem: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
    workshopTaskLineItem: { findFirst: jest.fn() },
    stockTransferLine: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn(),
    },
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
          useValue: {
            getTenantId: jest.fn().mockResolvedValue('tenant-1'),
            getAuthenticatedUser: jest
              .fn()
              .mockReturnValue({ userId: 'uid-1' }),
          },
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

  describe('createItem unit (AUT-1466)', () => {
    const base = {
      sku: 'OIL-1',
      name: 'Motoröl',
      cost_price: 1,
      retail_price: 2,
    };

    it('rejects an unknown unit with INVENTORY_UNIT_INVALID', async () => {
      await expect(
        service.createItem({ ...base, unit: 'banane' }),
      ).rejects.toMatchObject({ response: { code: 'INVENTORY_UNIT_INVALID' } });
    });
  });

  describe('createItem revenue group (AUT-2170)', () => {
    const base = {
      sku: 'RG-1',
      name: 'Reifen',
      cost_price: 10,
      retail_price: 20,
    };

    it('rejects a revenue group that is not in the tenant or is deactivated (AUT-2169)', async () => {
      mockPrismaService.revenueGroup.findFirst.mockResolvedValue(null);

      await expect(
        service.createItem({ ...base, revenue_group_id: 99 }),
      ).rejects.toThrow(/Revenue group with ID 99 not found/);
      expect(mockPrismaService.revenueGroup.findFirst).toHaveBeenCalledWith({
        where: { id: 99, tenant_id: 'tenant-1', is_active: true },
      });
      expect(mockPrismaService.catalogItem.create).not.toHaveBeenCalled();
    });
  });

  describe('createItem default revenue group (AUT-2168)', () => {
    const input = {
      sku: 'DEF-1',
      name: 'Filter',
      cost_price: 1,
      retail_price: 2,
    };
    const created = {
      id: 'i2',
      sku: 'DEF-1',
      name: 'Filter',
      cost_price: 1,
      retail_price: 2,
      unit: 'pcs',
      revision: BigInt(1),
    };

    beforeEach(() => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([]);
      mockPrismaService.catalogItem.create.mockResolvedValue(created);
    });

    it('assigns the tenant default group when none is given', async () => {
      mockPrismaService.revenueGroup.findFirst.mockResolvedValue({ id: 7 });
      await service.createItem(input);
      expect(mockPrismaService.revenueGroup.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', is_default: true },
        }),
      );
      expect(mockPrismaService.catalogItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ revenue_group_id: 7 }),
        }),
      );
    });

    it('keeps an explicit group and leaves it empty without a default', async () => {
      mockPrismaService.revenueGroup.findFirst.mockResolvedValueOnce({ id: 3 });
      await service.createItem({ ...input, revenue_group_id: 3 });
      expect(mockPrismaService.catalogItem.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ revenue_group_id: 3 }),
        }),
      );
      mockPrismaService.revenueGroup.findFirst.mockResolvedValue(null);
      await service.createItem(input);
      expect(mockPrismaService.catalogItem.create).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ revenue_group_id: null }),
        }),
      );
    });
  });

  describe('createItem (AUT-1461)', () => {
    const base = { name: 'Dup', cost_price: 10, retail_price: 5 };
    const created = {
      id: 'i1',
      sku: 'UIA-WS-01',
      name: 'Dup',
      cost_price: 10,
      retail_price: 5,
      unit: 'pcs',
      revision: BigInt(1),
    };

    it('stores the trimmed SKU after a tenant-scoped check on upper(btrim(sku))', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([]);
      mockPrismaService.catalogItem.create.mockResolvedValue(created);

      await service.createItem({ ...base, sku: '  UIA-WS-01 ' });

      expect(mockPrismaService.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            sku: { contains: 'UIA-WS-01', mode: 'insensitive' },
          },
        }),
      );
      expect(mockPrismaService.catalogItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sku: 'UIA-WS-01' }),
        }),
      );
    });

    it('treats _ and % as plain characters: AB_1007 is accepted while AB-1007 exists', async () => {
      // The DB prefilter escapes `_`; even if it returned AB-1007, the key comparison differs.
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        { id: 'x', sku: 'AB-1007' },
      ]);
      mockPrismaService.catalogItem.create.mockResolvedValue({
        ...created,
        sku: 'AB_1007',
      });

      await expect(
        // AB-1007 is a similar number (AUT-3130); confirmed here, the case under test is the escaping.
        service.createItem({
          ...base,
          sku: 'AB_1007',
          confirm_similar_sku: true,
        }),
      ).resolves.toBeDefined();
      expect(mockPrismaService.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            sku: { contains: 'AB\\_1007', mode: 'insensitive' },
          }),
        }),
      );
    });

    it('catches a stored value with edge whitespace', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        { id: 'x', sku: ' ABC' },
      ]);

      await expect(
        service.createItem({ ...base, sku: 'abc' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects of-1007-mah when OF-1007-MAH exists with INVENTORY_ITEM_SKU_EXISTS and the existing item', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        { id: 'x', sku: 'OF-1007-MAH' },
      ]);

      const error: unknown = await service
        .createItem({ ...base, sku: 'of-1007-mah' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVENTORY_ITEM_SKU_EXISTS',
        sku: 'of-1007-mah',
        itemId: 'x',
      });
      expect(mockPrismaService.catalogItem.create).not.toHaveBeenCalled();
    });

    it('maps a unique-index race to INVENTORY_ITEM_SKU_EXISTS', async () => {
      mockPrismaService.catalogItem.findMany
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'x', sku: 'ABC' }]);
      mockPrismaService.catalogItem.create.mockRejectedValue({ code: 'P2002' });

      const error: unknown = await service
        .createItem({ ...base, sku: 'ABC' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVENTORY_ITEM_SKU_EXISTS',
        itemId: 'x',
      });
    });

    it('still answers INVENTORY_ITEM_SKU_EXISTS (itemId null) when the unique index fires but the capped lookup finds no holder', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([]);
      mockPrismaService.catalogItem.create.mockRejectedValue({ code: 'P2002' });

      const error: unknown = await service
        .createItem({ ...base, sku: '0986' })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INVENTORY_ITEM_SKU_EXISTS',
        sku: '0986',
        itemId: null,
      });
    });
  });

  describe('similar part numbers (AUT-3130)', () => {
    const base = { name: 'Öl', cost_price: 10, retail_price: 15 };
    const holder = {
      id: 'x',
      sku: 'AU-OEL-5W30',
      brand_id: null,
      unit: 'l',
    };
    /** Answers the separator-free lookup only; the exact duplicate check finds nothing. */
    const holding = (rows: object[]) =>
      mockPrismaService.catalogItem.findMany.mockImplementation(
        async ({ where }: { where: { sku_search?: unknown } }) =>
          where.sku_search ? rows : [],
      );

    beforeEach(() => {
      mockPrismaService.catalogItem.create.mockResolvedValue({
        id: 'new',
        sku: 'AUOEL5W30',
        name: 'Öl',
        cost_price: 10,
        retail_price: 15,
        unit: 'l',
        revision: BigInt(1),
      });
    });

    afterEach(() => {
      mockPrismaService.catalogItem.findMany.mockReset();
    });

    it.each(['AUOEL5W30', 'au oel 5w30'])(
      'refuses %s of the same brand with INVENTORY_ITEM_SKU_SIMILAR',
      async (sku) => {
        holding([holder]);

        const error: unknown = await service
          .createItem({ ...base, sku })
          .catch((e: unknown) => e);

        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'INVENTORY_ITEM_SKU_SIMILAR',
          sku: 'AU-OEL-5W30',
          itemId: 'x',
        });
        expect(mockPrismaService.catalogItem.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              tenant_id: 'tenant-1',
              sku_search: { equals: expect.any(String), mode: 'insensitive' },
              brand_id: null,
            },
          }),
        );
        expect(mockPrismaService.catalogItem.create).not.toHaveBeenCalled();
      },
    );

    it('creates after an explicit confirmation', async () => {
      holding([holder]);

      await service.createItem({
        ...base,
        sku: 'AUOEL5W30',
        confirm_similar_sku: true,
      });

      expect(mockPrismaService.catalogItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sku: 'AUOEL5W30' }),
        }),
      );
    });

    it('creates when only another brand holds the number', async () => {
      mockPrismaService.brand.findFirst.mockResolvedValue({ id: 7 });
      holding([]);

      await service.createItem({ ...base, sku: 'AUOEL5W30', brandId: 7 });

      expect(mockPrismaService.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ brand_id: 7 }),
        }),
      );
      expect(mockPrismaService.catalogItem.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sku: 'AUOEL5W30', brand_id: 7 }),
        }),
      );
    });

    it('lists similar parts of every brand with the stock of the active site', async () => {
      holding([{ ...holder, brand_id: 3 }]);
      mockPrismaService.site.findFirst.mockResolvedValue({ id: 'site-1' });
      mockPrismaService.inventoryStock.findMany.mockResolvedValue([
        {
          id: 's1',
          catalog_item_id: 'x',
          location_id: 'l1',
          quantity_on_hand: new Prisma.Decimal('20.8'),
          quantity_reserved: new Prisma.Decimal('0'),
        },
      ]);

      await expect(service.findSimilarBySku('au oel 5w30')).resolves.toEqual([
        {
          itemId: 'x',
          sku: 'AU-OEL-5W30',
          brandId: 3,
          unit: 'l',
          quantityAvailable: 20.8,
        },
      ]);
    });

    it('lists nothing for the exact number (that is the hard duplicate) or a number without letters and digits', async () => {
      holding([holder]);

      await expect(service.findSimilarBySku('au-oel-5w30')).resolves.toEqual(
        [],
      );
      await expect(service.findSimilarBySku('---')).resolves.toEqual([]);
    });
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

      mockPrismaService.stockTransferReservation.findMany.mockResolvedValueOnce(
        ['0.5', '0.5'].map((quantity) => ({
          location_id: 'loc-1',
          transfer_id: 'transfer-1',
          quantity: new Prisma.Decimal(quantity),
          transfer: { transfer_number: 'TR-2026-0001' },
        })),
      );

      const result = await service.findStockByLocation('item-1');

      expect(
        mockPrismaService.stockTransferReservation.findMany.mock.calls[0][0]
          .where,
      ).toEqual({
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        catalog_item_id: 'item-1',
        released_at: null,
      });
      expect(result).toEqual([
        {
          location_id: 'loc-1',
          location_code: 'WH-VIE-01-A01',
          location_name: 'A01',
          quantity_on_hand: 3,
          quantity_reserved: 1,
          last_movement_at: '2026-12-01T10:00:00.000Z',
          transfer_reservations: [
            {
              transfer_id: 'transfer-1',
              transfer_number: 'TR-2026-0001',
              quantity: 1,
            },
          ],
        },
        {
          location_id: 'loc-2',
          location_code: 'WH-VIE-01-A02',
          location_name: 'A02',
          quantity_on_hand: 10,
          quantity_reserved: 0,
          last_movement_at: null,
          transfer_reservations: [],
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

  describe('findStockAtOtherSites', () => {
    it('throws NotFound for an item of another tenant', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue(null);
      await expect(service.findStockAtOtherSites('x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mockPrismaService.site.findMany).not.toHaveBeenCalled();
    });

    it('lists other-site stock for the item', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        id: 'item-1',
      });
      mockPrismaService.site.findMany.mockResolvedValue([
        { id: 'site-2', code: 'GRZ', name: 'Graz' },
      ]);
      mockPrismaService.inventoryStock.findMany.mockResolvedValue([
        {
          id: 's1',
          site_id: 'site-2',
          location_id: 'l1',
          quantity_on_hand: new Prisma.Decimal(12),
          quantity_reserved: new Prisma.Decimal(0),
        },
      ]);
      await expect(service.findStockAtOtherSites('item-1')).resolves.toEqual([
        {
          site_id: 'site-2',
          site_code: 'GRZ',
          site_name: 'Graz',
          quantity_available: 12,
        },
      ]);
      expect(
        mockPrismaService.site.findMany.mock.calls[0][0].where,
      ).toMatchObject({
        tenant_id: 'tenant-1',
        id: { not: 'site-1' },
      });
    });
  });

  describe('checkAvailability', () => {
    beforeEach(() => {
      // candidate prefilter echoes the normalised key as stored SKU
      mockPrismaService.catalogItem.findMany.mockImplementation(
        async ({ where }: { where: { sku: { contains: string } } }) => [
          { id: 'item-1', sku: where.sku.contains },
        ],
      );
    });

    it('finds the part by trimmed, case-insensitive SKU like REST (AUT-2559)', async () => {
      mockPrismaService.catalogItem.findFirst
        .mockResolvedValueOnce({ id: 'item-r8', sku: 'QA24-R8-002' })
        .mockResolvedValueOnce({
          sku: 'QA24-R8-002',
          name: 'Part',
          brand: null,
          stocks: [],
          superseded_by: null,
        });

      const result = await service.checkAvailability(' qa24-r8-002 ');

      expect(result.sku).toBe('QA24-R8-002');
      expect(
        mockPrismaService.catalogItem.findFirst.mock.calls.at(-1)?.[0].where,
      ).toEqual({ tenant_id: 'tenant-1', id: 'item-r8' });
      expect(
        mockPrismaService.catalogItem.findFirst.mock.calls[0][0].where,
      ).toEqual({
        tenant_id: 'tenant-1',
        sku: { equals: 'QA24-R8-002', mode: 'insensitive' },
      });
    });

    it('finds an exact SKU even when 100 other parts contain it (AUT-2559)', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue(
        Array.from({ length: 100 }, (_, i) => ({
          id: `other-${i}`,
          sku: `W100-${i}`,
        })),
      );
      mockPrismaService.catalogItem.findFirst
        .mockResolvedValueOnce({ id: 'item-100', sku: '100' })
        .mockResolvedValueOnce({
          sku: '100',
          name: 'Part',
          brand: null,
          stocks: [],
          superseded_by: null,
        });

      const result = await service.checkAvailability('100');

      expect(result.sku).toBe('100');
      expect(mockPrismaService.catalogItem.findMany).not.toHaveBeenCalled();
    });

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
        .mockResolvedValueOnce({ id: 'a', sku: 'PART-A' })
        .mockResolvedValueOnce(partA)
        .mockResolvedValueOnce({ id: 'b', sku: 'PART-B' })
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
      mockPrismaService.catalogItem.findMany.mockResolvedValue([]);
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

  describe('findOne supersession (AUT-1472)', () => {
    const stock = (qty: number) => ({
      quantity_on_hand: new Prisma.Decimal(qty),
      quantity_reserved: new Prisma.Decimal(0),
      location: { name: 'A1', site_id: 'site-1', type: 'bin' },
    });
    const row = (id: string, sku: string, next: string | null, qty = 0) => ({
      id,
      sku,
      name: sku,
      brand: { name: 'VW' },
      brand_id: 1,
      retail_price: 10,
      cost_price: 5,
      defaultLocations: [],
      stocks: qty ? [stock(qty)] : [],
      superseded_by: next ? { id: next, sku: `sku-${next}` } : null,
      revision: BigInt(1),
    });

    it('WHEN the item is superseded THEN detail names the direct successor and the available end of the chain with quantity, tenant-scoped', async () => {
      const fm = mockPrismaService.catalogItem.findFirst;
      fm.mockResolvedValueOnce(row('a', '06J-C', 'b'))
        .mockResolvedValueOnce(row('b', '06J-Q', 'c'))
        .mockResolvedValueOnce(row('c', '06J-B', null, 23));

      const result = await service.findOne('a');

      expect(result.superseded_by).toEqual({ id: 'b', sku: 'sku-b' });
      expect(result.available_successor).toEqual({
        id: 'c',
        sku: '06J-B',
        quantity_available: 23,
      });
      expect(fm).toHaveBeenCalledTimes(3);
      for (const call of fm.mock.calls) {
        expect(call[0].where.tenant_id).toBe('tenant-1');
      }
    });

    it.each([
      ['a ledger transaction', true],
      ['no booking', false],
    ])(
      'WHEN the item has %s THEN detail unit_locked is %s (AUT-2554)',
      async (_label, locked) => {
        mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce(
          row('a', 'X', null, 0),
        );
        mockPrismaService.inventoryTransaction.findFirst.mockResolvedValueOnce(
          locked ? { id: 'tx-1' } : null,
        );

        const result = await service.findOne('a');

        expect(result.unit_locked).toBe(locked);
      },
    );

    it('WHEN the item is not superseded THEN no successor is returned and no extra query runs', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce(
        row('a', 'X', null, 3),
      );
      const result = await service.findOne('a');
      expect(result.superseded_by).toBeNull();
      expect(result.available_successor).toBeNull();
      expect(mockPrismaService.catalogItem.findFirst).toHaveBeenCalledTimes(1);
    });

    it('WHEN the chain is a cycle THEN it terminates without a successor', async () => {
      mockPrismaService.catalogItem.findFirst
        .mockResolvedValueOnce(row('a', 'A', 'b'))
        .mockResolvedValueOnce(row('b', 'B', 'a'));
      const result = await service.findOne('a');
      expect(result.available_successor).toBeNull();
    });

    describe('part search with successors (AUT-3369)', () => {
      type Row = ReturnType<typeof row> & {
        deactivated_at?: Date;
        _count?: { stocks: number };
      };
      type ReadArgs = {
        where: { tenant_id: string; id?: { in: string[] } };
        select?: object;
      };
      const reads = () =>
        mockPrismaService.catalogItem.findMany.mock.calls.map(
          (call) => call[0] as ReadArgs,
        );

      /** The page holds `page`; the chain reads answer from `stored` by id. */
      const search = async (page: Row[], stored: Row[], asked = true) => {
        mockPrismaService.catalogItem.findMany.mockReset();
        mockPrismaService.catalogItem.findMany.mockImplementation(
          async (args: ReadArgs) => {
            const ids = args.where.id?.in;
            if (!ids) return page;
            const found = stored.filter((part) => ids.includes(part.id));
            return args.select
              ? found.map((part) => ({
                  id: part.id,
                  superseded_by_id: part.superseded_by?.id ?? null,
                }))
              : found;
          },
        );
        mockPrismaService.catalogItem.count.mockResolvedValue(page.length);
        const result = await service.findAll({ withSuccessors: asked });
        return result.data;
      };
      const successorOf = (hit: object) =>
        (hit as { successor_item?: { id: string } }).successor_item;

      it('WHEN a hit is superseded THEN it carries the chain end with stock and price, tenant-scoped', async () => {
        const [hit] = await search(
          [row('a', '06J-C', 'b', 3)],
          [row('b', '06J-Q', 'c'), row('c', '06J-B', null, 25)],
        );

        expect(hit).toMatchObject({ sku: '06J-C', quantity_available: 3 });
        expect(successorOf(hit)).toMatchObject({
          id: 'c',
          sku: '06J-B',
          quantity_available: 25,
          price: 10,
        });
        for (const read of reads()) {
          expect(read.where.tenant_id).toBe('tenant-1');
        }
      });

      it('WHEN more hits are superseded THEN the number of queries stays the same', async () => {
        const stored = [row('m', 'M', 'end'), row('end', 'END', null, 1)];
        const page = (count: number) =>
          Array.from({ length: count }, (_, i) => row(`a${i}`, `A${i}`, 'm'));

        await search(page(1), stored);
        const forOne = reads().length;
        const hits = await search(page(10), stored);

        expect(reads()).toHaveLength(forOne);
        expect(hits.map((hit) => successorOf(hit)?.id)).toEqual(
          Array(10).fill('end'),
        );
        expect(mockPrismaService.catalogItem.findFirst).not.toHaveBeenCalled();
      });

      it.each([
        ['without stock is not offered', 0, undefined],
        ['with stock left stays offered', 1, 'b'],
      ])(
        'WHEN the chain end is deactivated THEN one %s',
        async (_label, stocks, expected) => {
          const end = {
            ...row('b', 'B', null, stocks),
            deactivated_at: new Date(),
            _count: { stocks },
          };

          const [hit] = await search([row('a', 'A', 'b')], [end]);

          expect(successorOf(hit)?.id).toBe(expected);
        },
      );

      it('WHEN the chain is a loop THEN the hit comes without a successor and nothing fails', async () => {
        const [hit] = await search(
          [row('a', 'A', 'b')],
          [row('b', 'B', 'a'), row('a', 'A', 'b')],
        );

        expect(hit).toMatchObject({ sku: 'A' });
        expect(hit).not.toHaveProperty('successor_item');
      });

      it('WHEN successors are not asked for THEN no chain is read', async () => {
        const [hit] = await search([row('a', 'A', 'b')], [], false);

        expect(hit).not.toHaveProperty('successor_item');
        expect(reads()).toHaveLength(1);
      });
    });
  });

  describe('findAll', () => {
    it('adds the open on-order quantity of the active site to each row (AUT-1576)', async () => {
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: '1',
          sku: 'OF-1007',
          name: 'Oil filter',
          brand: { name: 'Mahle' },
          brand_id: 1,
          retail_price: 10,
          cost_price: 4,
          defaultLocations: [],
          stocks: [],
          superseded_by: null,
          revision: BigInt(1),
        },
      ]);
      mockPrismaService.catalogItem.count.mockResolvedValue(1);
      mockPrismaService.purchaseOrderItem.findMany.mockResolvedValueOnce([
        {
          catalog_item_id: '1',
          quantity: new Prisma.Decimal(4),
          quantity_received: new Prisma.Decimal(0),
          purchase_order: {
            id: 'po-1',
            order_number: 'PO-2026-0002',
            vendor: { name: 'Mahle' },
          },
        },
      ]);

      const result = await service.findAll({ page: 1, pageSize: 10 });

      expect(result.data[0]).toMatchObject({
        quantity_on_order: 4,
        on_order_sources: [
          { kind: 'PURCHASE_ORDER', number: 'PO-2026-0002', quantity: 4 },
        ],
      });
      expect(
        mockPrismaService.purchaseOrderItem.findMany.mock.calls[0][0].where,
      ).toMatchObject({
        tenant_id: 'tenant-1',
        purchase_order: { site_id: 'site-1' },
      });
    });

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
              location: {
                code: 'L-1',
                name: 'Loc 1',
                site_id: 'site-1',
                type: 'bin',
              },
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
          superseded_by: { id: '3', sku: 'SKU-3' },
          revision: BigInt(20),
        },
      ];
      (prisma.catalogItem.findMany as jest.Mock).mockResolvedValue(mockItems);
      (prisma.catalogItem.count as jest.Mock).mockResolvedValue(2);

      const result = await service.findAll({ page: 1, pageSize: '10' });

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
            quantity_on_hand: 10,
            quantity_available: 8,
            warehouse_location: 'L-1 — Loc 1',
            warehouse_location_quantity: 8,
            warehouse_location_more: 0,
            revision: 10,
            quantity_on_order: 0,
            on_order_sources: [],
            default_location: null,
            default_locations: [],
            superseded_by: null,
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
            quantity_on_hand: 0,
            quantity_available: 0,
            warehouse_location: null,
            warehouse_location_quantity: null,
            warehouse_location_more: 0,
            revision: 20,
            quantity_on_order: 0,
            on_order_sources: [],
            default_location: null,
            default_locations: [],
            superseded_by: { id: '3', sku: 'SKU-3' },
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

    it('also matches the search by exact EAN and normalised OEM number, tenant-scoped', async () => {
      await service.findAll({ page: 1, limit: 10, search: '04e-115 561' });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            OR: expect.arrayContaining([
              { ean: '04e-115 561' },
              { oem_normalized: { has: '04E115561' } },
            ]),
          }),
        }),
      );
    });

    it('should filter to brands the vendor supports (vendorId)', async () => {
      await service.findAll({ page: 1, limit: 10, vendorId: 'vendor-1' });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            brand: {
              vendors: { some: { id: 'vendor-1', tenant_id: 'tenant-1' } },
            },
            AND: [visible],
          },
        }),
      );
    });

    it('should filter to brands the vendor does not support (notVendorId)', async () => {
      await service.findAll({ page: 1, limit: 10, notVendorId: 'vendor-1' });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            brand: {
              vendors: { none: { id: 'vendor-1', tenant_id: 'tenant-1' } },
            },
            AND: [visible],
          },
        }),
      );
    });

    it('should combine vendorId and notVendorId in one brand relation filter', async () => {
      await service.findAll({
        page: 1,
        limit: 10,
        vendorId: 'vendor-1',
        notVendorId: 'vendor-2',
      });

      const where = (prisma.catalogItem.findMany as jest.Mock).mock.calls.at(
        -1,
      )[0].where;
      expect(where.brand.vendors).toEqual({
        some: { id: 'vendor-1', tenant_id: 'tenant-1' },
        none: { id: 'vendor-2', tenant_id: 'tenant-1' },
      });
    });

    it('should load the supplying vendors of each brand only for notVendorId searches', async () => {
      await service.findAll({ page: 1, limit: 10, notVendorId: 'vendor-1' });
      const withVendors = (
        prisma.catalogItem.findMany as jest.Mock
      ).mock.calls.at(-1)[0].include.brand;
      expect(withVendors.include.vendors.where).toEqual({
        tenant_id: 'tenant-1',
      });

      await service.findAll({ page: 1, pageSize: '10' });
      expect(
        (prisma.catalogItem.findMany as jest.Mock).mock.calls.at(-1)[0].include
          .brand,
      ).toBe(true);
    });

    it('should support fuzzy search across name, sku, and brand', async () => {
      const search = 'bosch';
      await service.findAll({ page: 1, limit: 10, search });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: wordsOrCode(search),
        }),
      );
    });

    it.each([
      ['has a hit', [{ id: 'item-1' }], false],
      ['finds nothing', [], true],
    ])(
      'should add the folded name only when the typed spelling %s (AUT-3131)',
      async (_case, literalHits, folded) => {
        const findMany = prisma.catalogItem.findMany as jest.Mock;
        findMany.mockReset();
        findMany.mockResolvedValueOnce(literalHits).mockResolvedValue([]);

        await service.findAll({ page: 1, limit: 10, search: 'groesser' });

        const [probe, list] = findMany.mock.calls.map(([args]) => args.where);
        expect(JSON.stringify(probe)).not.toContain('search_key');
        expect(probe.tenant_id).toBe('tenant-1');
        expect(list.tenant_id).toBe('tenant-1');
        expect(
          JSON.stringify(list).includes('"search_key":{"contains":"grosser"}'),
        ).toBe(folded);
      },
    );

    it.each([
      ['of1007', 'of1007'],
      ['06J115561B', '06J115561B'],
      ['of-1007-mah', 'of1007mah'],
    ])(
      'should search %s on the separator-free sku column',
      async (search, normalized) => {
        await service.findAll({ page: 1, limit: 10, search });

        const where = (prisma.catalogItem.findMany as jest.Mock).mock.calls.at(
          -1,
        )[0].where;
        expect(where.tenant_id).toBe('tenant-1');
        // Codes of 4+ characters also match EAN/OEM, which wraps the word clauses in an OR (AUT-1448).
        const words = where.OR?.[0].AND ?? where.AND;
        expect(words).toContainEqual(
          expect.objectContaining({
            OR: expect.arrayContaining([
              { sku_search: { contains: normalized, mode: 'insensitive' } },
            ]),
          }),
        );
      },
    );

    it('should skip the normalized sku clause when a term has no letters or digits', async () => {
      await service.findAll({ page: 1, limit: 10, search: '--' });

      const where = (prisma.catalogItem.findMany as jest.Mock).mock.calls.at(
        -1,
      )[0].where;
      expect(JSON.stringify(where.AND ?? [])).not.toContain('sku_search');
    });

    it.each(['Mahle Oil', 'Oil Filter Mahle', 'Bosch Wiper'])(
      'should require every word of "%s" to match sku, name or brand',
      async (search) => {
        await service.findAll({ page: 1, limit: 10, search });

        expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: wordsOrCode(search),
          }),
        );
      },
    );

    it('should ignore a blank search', async () => {
      await service.findAll({ page: 1, limit: 10, search: '   ' });

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', AND: [visible] },
        }),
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

    it('should sort by id alone when the requested column is derived', async () => {
      await service.findAll({
        page: 1,
        limit: 10,
        sortField: 'status',
        sortDirection: 'asc',
      });

      const [queryArgs] = (prisma.catalogItem.findMany as jest.Mock).mock
        .calls[0];
      expect(queryArgs.orderBy).toEqual([{ id: 'asc' }]);
    });

    it('should filter by location', async () => {
      const location = '11111111-1111-4111-8111-111111111111';
      await service.findAll({ page: 1, limit: 10, location });

      expect(mockPrismaService.storageLocation.findMany).toHaveBeenCalledTimes(
        1,
      );
      expect(mockPrismaService.storageLocation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
          }),
        }),
      );

      expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            AND: [visible],
            stocks: {
              some: {
                tenant_id: 'tenant-1',
                location: {
                  tenant_id: 'tenant-1',
                  site_id: 'site-1',
                  type: { notIn: ['staging_tote', 'in_transit', 'blocked'] },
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
  describe('findBySku (AUT-1459)', () => {
    it('returns the holder of the part number (trimmed, case-insensitive), or null', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce({
        id: 'item-42',
        sku: 'OF-1007-MAH',
      });
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce({
        deactivated_at: null,
      });
      await expect(service.findBySku(' of-1007-mah ')).resolves.toEqual({
        id: 'item-42',
        inactive: false,
      });
      expect(mockPrismaService.catalogItem.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            sku: { equals: 'OF-1007-MAH', mode: 'insensitive' },
          },
        }),
      );
      // wildcards are escaped and a wildcard-matched row is rejected
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce({
        id: 'item-x',
        sku: 'OFX1007',
      });
      mockPrismaService.catalogItem.findMany.mockResolvedValueOnce([]);
      await expect(service.findBySku('of_1007')).resolves.toBeNull();
      expect(
        mockPrismaService.catalogItem.findFirst.mock.calls.at(-1)?.[0].where,
      ).toEqual({
        tenant_id: 'tenant-1',
        sku: { equals: 'OF\\_1007', mode: 'insensitive' },
      });
      // legacy row with edge whitespace: falls back to the prefilter
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.catalogItem.findMany.mockResolvedValueOnce([
        { id: 'item-43', sku: ' OF-1 ' },
      ]);
      await expect(service.findBySku('of-1')).resolves.toEqual({
        id: 'item-43',
        inactive: false,
      });
      mockPrismaService.catalogItem.findFirst.mockResolvedValueOnce(null);
      mockPrismaService.catalogItem.findMany.mockResolvedValueOnce([]);
      await expect(service.findBySku('B')).resolves.toBeNull();
    });
  });
});
