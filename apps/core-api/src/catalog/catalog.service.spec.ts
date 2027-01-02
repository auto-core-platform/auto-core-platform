import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { CatalogService } from './catalog.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { NotFoundException } from '@nestjs/common';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { LocationType, Prisma } from '@prisma/client';
import { inventoryTermWhere } from '../inventory/inventory-search-where.js';

describe('CatalogService Search (Mocked)', () => {
  let service: CatalogService;

  const mockPrisma = {
    workshopOrder: {
      findFirst: vi.fn(),
      findUnique: vi.fn(),
    },
    laborOperation: {
      findMany: vi.fn(),
    },
    masterPart: {
      findMany: vi.fn(),
    },
    catalogItem: {
      findMany: vi.fn(),
    },
    partFitment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    laborFitment: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    catalogProviderSettings: {
      findFirst: vi.fn().mockResolvedValue({ aw_minutes: 6 }),
    },
    vehicle: { findFirst: vi.fn().mockResolvedValue(null) },
    catalogOemConcernMake: { findFirst: vi.fn().mockResolvedValue(null) },
    brand: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleMakeAlias: { findMany: vi.fn().mockResolvedValue([]) },
  };

  const mockTenantContext = {
    getTenantId: vi.fn().mockResolvedValue('test-tenant-id'),
    getAuthenticatedUser: vi.fn(() => ({ role: 'OWNER' })),
  };

  const mockSiteContext = {
    getSiteId: vi.fn().mockResolvedValue('test-site-id'),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogService,
        {
          provide: PrismaService,
          useValue: mockPrisma,
        },
        {
          provide: TenantContextService,
          useValue: mockTenantContext,
        },
        {
          provide: SiteContextService,
          useValue: mockSiteContext,
        },
      ],
    }).compile();

    service = module.get<CatalogService>(CatalogService);
  });

  afterEach(() => {
    vi.clearAllMocks();
    mockPrisma.laborFitment.findMany.mockReset().mockResolvedValue([]);
  });

  it('should include universal items (no fitments) and specific items in the search query', async () => {
    // 1. Mock Workshop Order & Vehicle
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: 'CHPA',
      },
    });

    // 2. Mock search results
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      {
        id: '1',
        code: 'UNIVERSAL',
        description: 'Universal Item',
        standard_aw: 1,
        hourly_rate: 100,
        category: { name: 'General' },
      },
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    // 3. Perform search
    const query = 'test';
    const workshopOrderId = 'mock-order-id';
    await service.search(query, workshopOrderId);

    // 4. Candidates are read in the tenant, without a fitment restriction and with the category name
    expect(mockPrisma.laborOperation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'test-tenant-id', is_active: true },
        select: expect.objectContaining({
          category: { select: { name: true } },
        }),
        orderBy: [{ code: 'asc' }],
      }),
    );
  });

  it('finds labor by exact code regardless of fitments (BRK-001, Golf VII 2018)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      {
        id: 'op-1',
        code: 'BRK-001',
        description: 'Front Brake Pad Replacement',
        standard_aw: 1.5,
        hourly_rate: 100,
        category: { name: 'Brakes' },
      },
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    const result = await service.search('BRK-001', 'mock-order-id');

    expect(result.labor).toEqual([
      expect.objectContaining({
        code: 'BRK-001',
        standardAw: 1.5,
        standardHours: 0.15,
      }),
    ]);
    const where = mockPrisma.laborOperation.findMany.mock.calls[0][0].where;
    expect(where.tenant_id).toBe('test-tenant-id');
    expect(JSON.stringify(where)).not.toContain('fitments');
  });

  it.each([
    {
      name: 'Audi A4 B9 gets the fitment time first',
      vehicle: { make: 'Audi', model: 'A4 B9', year: 2019, engine_code: null },
      expected: [
        ['BRK-001', 2.5, 'FITMENT'],
        ['AAA-000', 1, 'OPERATION'],
      ],
      hours: 0.25,
    },
    {
      name: 'Golf VII keeps the standard time',
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
      expected: [
        ['AAA-000', 1, 'OPERATION'],
        ['BRK-001', 1, 'OPERATION'],
      ],
      hours: 0.1,
    },
  ])('$name', async ({ vehicle, expected, hours }) => {
    const op = {
      id: 'op-1',
      code: 'BRK-001',
      description: 'Front Brake Pad Replacement',
      standard_aw: 1,
      hourly_rate: 100,
      category: { name: 'Brakes' },
    };
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({ vehicle });
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      { ...op, id: 'op-0', code: 'AAA-000' },
      op,
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);
    mockPrisma.laborFitment.findMany.mockResolvedValueOnce([
      {
        id: 'f-1',
        labor_operation_id: 'op-1',
        make: 'Audi',
        model: 'A4 B9',
        year_from: null,
        year_to: null,
        engine_code: null,
        standard_aw: 2.5,
      },
    ]);

    const result = await service.search('Brake', 'mock-order-id');

    expect(
      result.labor.map((l) => [l.code, l.standardAw, l.timeSource]),
    ).toEqual(expected);
    expect(result.labor.find((l) => l.code === 'BRK-001')?.standardHours).toBe(
      hours,
    );
    expect(mockPrisma.laborFitment.findMany.mock.calls[0][0].where).toEqual(
      expect.objectContaining({ tenant_id: 'test-tenant-id' }),
    );
  });

  it('puts the exact code above an operation with a fitment time (AUT-3452)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: { make: 'Audi', model: 'A4 B9', year: 2019, engine_code: null },
    });
    const op = { standard_aw: 1, hourly_rate: 100, category: null };
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      { ...op, id: 'op-fit', code: 'AAA-1', description: 'Check BR-900' },
      { ...op, id: 'op-code', code: 'BR-900', description: 'Front pads' },
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);
    mockPrisma.laborFitment.findMany.mockResolvedValueOnce([
      {
        id: 'f-1',
        labor_operation_id: 'op-fit',
        make: 'Audi',
        model: 'A4 B9',
        year_from: null,
        year_to: null,
        engine_code: null,
        standard_aw: 2,
      },
    ]);

    const result = await service.search('br900', 'mock-order-id');

    expect(result.labor.map((l) => l.code)).toEqual(['BR-900', 'AAA-1']);
  });

  it('puts the typed code above a lookalike code with a fitment time (AUT-3452)', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: { make: 'Audi', model: 'A4 B9', year: 2019, engine_code: null },
    });
    const op = { standard_aw: 1, hourly_rate: 100, category: null };
    mockPrisma.laborOperation.findMany.mockResolvedValue([
      { ...op, id: 'op-wrong', code: '1-01', description: 'Front pads' },
      { ...op, id: 'op-typed', code: '10-1', description: 'Rear pads' },
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);
    mockPrisma.laborFitment.findMany.mockResolvedValueOnce([
      {
        id: 'f-1',
        labor_operation_id: 'op-wrong',
        make: 'Audi',
        model: 'A4 B9',
        year_from: null,
        year_to: null,
        engine_code: null,
        standard_aw: 2,
      },
    ]);

    const result = await service.search('10-1', 'mock-order-id');

    expect(result.labor.map((l) => l.code)).toEqual(['10-1', '1-01']);
  });

  it('matches part fitment makes with the same alias normalization as time resolution', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Mercedes-Benz',
        model: 'C 220',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.partFitment.findMany.mockResolvedValueOnce([
      { make: 'MERCEDES BENZ' },
      { make: 'Audi' },
    ]);
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    await service.search('filter', 'mock-order-id');

    const where = mockPrisma.masterPart.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"make":{"in":["MERCEDES BENZ"]');
  });

  it('matches a "VW" part fitment to a vehicle stored as Volkswagen', async () => {
    mockPrisma.brand.findMany.mockResolvedValueOnce([
      { id: 1, name: 'Volkswagen', normalized_name: 'VOLKSWAGEN' },
    ]);
    mockPrisma.vehicleMakeAlias.findMany.mockResolvedValueOnce([
      { alias_normalized: 'VW', brand_id: 1 },
    ]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.partFitment.findMany.mockResolvedValueOnce([
      { make: 'VW' },
      { make: 'Audi' },
    ]);
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    await service.search('filter', 'mock-order-id');

    const where = mockPrisma.masterPart.findMany.mock.calls[0][0].where;
    expect(JSON.stringify(where)).toContain('"make":{"in":["VW"]');
  });

  it.each([
    ['oil', 'description fragment'],
    ['br', 'partial token'],
    ['Engine', 'category name'],
    ['BP-1015-MAH', 'catalog sku'],
  ])('should search catalog items by %s (%s)', async (query) => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    await service.search(query, 'mock-order-id');

    expect(mockPrisma.catalogItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'test-tenant-id',
          OR: expect.arrayContaining([{ AND: [inventoryTermWhere(query)] }]),
        }),
      }),
    );
  });

  it('should throw NotFoundException if workshop order vehicle is missing', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(service.search('test', 'invalid-id')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('should include universal master parts (no fitments) and exclude non-matching fitments', async () => {
    // 1. Mock Workshop Order & Vehicle
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: 'CHPA',
      },
    });

    // 2. Mock results: only the universal master part is returned
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([
      {
        id: 'mp-1',
        supplier_part_number: 'TEST-UNIV-001',
        description: 'Universal Oil Filter',
        brand: 'OEM',
      },
    ]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    // 3. Perform search
    await service.search('test', 'mock-order-id');

    // 4. Verify masterPart.findMany was called with universal-part (no fitments) OR matching fitments filter
    expect(mockPrisma.masterPart.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: expect.arrayContaining([
                expect.objectContaining({
                  fitments: { some: expect.any(Object) },
                }),
                expect.objectContaining({ fitments: { none: {} } }),
              ]),
            }),
          ]),
        }),
      }),
    );
  });

  it('returns a stock link for stock hits and none for master-part hits', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'cat-1',
        sku: 'BP-1014-ZF',
        name: 'Brake Pads',
        cost_price: null,
        retail_price: 74,
        brand: { name: 'ZF' },
        stocks: [],
      },
    ]);
    mockPrisma.masterPart.findMany.mockResolvedValue([
      {
        id: 'mp-1',
        supplier_part_number: 'MP-77',
        oem_number: null,
        description: 'Wiper',
        brand: 'Bosch',
      },
    ]);

    const result = await service.search('test', 'mock-order-id');

    expect(result.parts).toEqual([
      expect.objectContaining({ id: 'cat-1', catalogItemId: 'cat-1' }),
      expect.objectContaining({ id: 'mp-1', catalogItemId: null }),
    ]);
  });

  it('blanks the purchase price of stock hits for a sales member (AUT-3137)', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
      role: 'SALES',
    });
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'cat-1',
        sku: 'BP-1',
        name: 'Pads',
        cost_price: 35,
        retail_price: 74,
        brand: null,
        stocks: [],
      },
    ]);

    const result = await service.search('BP', 'mock-order-id');

    expect(result.parts).toEqual([
      expect.objectContaining({ costPrice: null, retailPrice: 74 }),
    ]);
  });

  it('restricts stock to the active site and excludes staging totes and transit', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      {
        id: 'cat-1',
        sku: 'BP-1',
        name: 'Pads',
        cost_price: null,
        retail_price: 10,
        brand: null,
        stocks: [
          {
            quantity_on_hand: new Prisma.Decimal(2),
            quantity_reserved: new Prisma.Decimal(2),
            location: { code: 'A-01', type: 'bin', deletedAt: null },
          },
          {
            quantity_on_hand: new Prisma.Decimal(3),
            quantity_reserved: new Prisma.Decimal(1),
            location: { code: 'B-01', type: 'bin', deletedAt: null },
          },
        ],
      },
      {
        id: 'cat-2',
        sku: 'BP-2',
        name: 'Discs',
        cost_price: null,
        retail_price: 10,
        brand: null,
        stocks: [],
      },
    ]);

    const result = await service.search('BP', 'mock-order-id');

    const args = mockPrisma.catalogItem.findMany.mock.calls[0][0];
    expect(args.select.stocks.where).toEqual({
      tenant_id: 'test-tenant-id',
      location: {
        tenant_id: 'test-tenant-id',
        site_id: 'test-site-id',
        type: {
          notIn: [
            LocationType.staging_tote,
            LocationType.in_transit,
            LocationType.blocked,
          ],
        },
      },
    });
    expect(args.select.stocks.orderBy).toEqual([{ location: { code: 'asc' } }]);
    expect(
      mockPrisma.workshopOrder.findFirst.mock.calls[0][0].where.site_id,
    ).toBe('test-site-id');
    expect(result.parts).toEqual([
      expect.objectContaining({
        id: 'cat-1',
        quantityOnHand: 5,
        quantityFree: 2,
        binLocation: 'A-01',
        brand: null,
      }),
      expect.objectContaining({
        id: 'cat-2',
        quantityOnHand: 0,
        binLocation: null,
        brand: null,
      }),
    ]);
    expect(JSON.stringify(result.parts)).not.toContain('N/A');
  });

  it('limits labor to the vehicle make and make-less operations by default', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
        make_brand_id: 7,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    await service.search('oil', 'mock-order-id');
    await service.search('oil', 'mock-order-id', 9);

    const makeFilter = (id: number) => ({
      OR: [{ make_brand_id: id }, { make_brand_id: null }],
    });
    // Each search reads the candidates, then the matching rows.
    const [first, , second] = mockPrisma.laborOperation.findMany.mock.calls;
    expect(first[0].where.AND).toContainEqual(makeFilter(7));
    expect(second[0].where.AND).toContainEqual(makeFilter(9));
  });

  it('matches stock articles on the separator-free SKU, EAN and OEM number like the warehouse', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
    });
    mockPrisma.laborOperation.findMany.mockResolvedValue([]);
    mockPrisma.masterPart.findMany.mockResolvedValue([]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([]);

    await service.search('0986.494-123', 'mock-order-id');

    // Exact hits are read first, then the word matches.
    const [exact, words] = mockPrisma.catalogItem.findMany.mock.calls.map(
      (call) => call[0].where,
    );
    expect(exact.tenant_id).toBe('test-tenant-id');
    const where = words;
    expect(where.tenant_id).toBe('test-tenant-id');
    expect(where.OR).toEqual([
      { AND: [inventoryTermWhere('0986.494-123')] },
      { ean: '0986.494-123' },
      { oem_normalized: { has: '0986494123' } },
    ]);
    expect(JSON.stringify(where)).toContain(
      '"sku_search":{"contains":"0986494123"',
    );
  });
});
