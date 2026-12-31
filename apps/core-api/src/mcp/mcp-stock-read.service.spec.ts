import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { CatalogService } from '../catalog/catalog.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { InventoryService } from '../inventory/inventory.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import type { VehicleStockReportsService } from '../vehicle-stock/vehicle-stock-reports.service.js';
import { mcpToolOutputSchemas } from './mcp-tool-output-schemas.js';
import { encodeMcpCursor } from './mcp-output.util.js';
import { McpStockReadService } from './mcp-stock-read.service.js';

const SITE_ACTIVE = '00000000-0000-4000-8000-0000000000a1';
const SITE_REQUESTED = '00000000-0000-4000-8000-0000000000a9';
const TENANT_A = '00000000-0000-4000-8000-000000000001';
const CATALOG_ITEM = '00000000-0000-4000-8000-0000000000c1';
const BIN_ID = '00000000-0000-4000-8000-0000000000b1';
const MASTER_PART_ID = '00000000-0000-4000-8000-0000000000m1';
const WORKSHOP_ORDER = '00000000-0000-4000-8000-0000000000w1';

const emptyStockAge = {
  data: [],
  meta: {
    total: 0,
    page: 1,
    limit: 10,
    pageSize: 10,
    totalPages: 0,
    pageCount: 0,
  },
  summary: {
    over_90_count: 0,
    over_90_cost_basis: '0.00',
    bucket_counts: {
      '0_30': 0,
      '31_60': 0,
      '61_90': 0,
      '91_180': 0,
      over_180: 0,
    },
  },
};

const emptyMargin = {
  data: [],
  meta: {
    total: 0,
    page: 1,
    limit: 10,
    pageSize: 10,
    totalPages: 0,
    pageCount: 0,
  },
  totals: {
    count: 0,
    gross_margin_known_count: 0,
    gross_margin_unknown_count: 0,
    gross_margin_total: '0.00',
    gross_margin_average: null,
    by_inventory_role: {
      USED: {
        count: 0,
        gross_margin_known_count: 0,
        gross_margin_unknown_count: 0,
        gross_margin_total: '0.00',
        gross_margin_average: null,
        gross_margin_percent_average: null,
        sale_price_total: '0.00',
        sale_price_average: null,
        cost_basis_total: '0.00',
        cost_basis_average: null,
        days_to_sell_average: null,
      },
    },
  },
};

describe('McpStockReadService AUT-428 stock ids', () => {
  it('adds catalog_item_id and bin_id to inventory search rows', async () => {
    const inventoryService = {
      findAll: jest.fn().mockResolvedValue({
        data: [
          {
            id: CATALOG_ITEM,
            sku: 'FILTER-DEMO-01',
            name: 'Oil filter',
            brand: 'Demo',
            brand_id: 1,
            price: 10,
            status: 'IN_STOCK',
            quantity_available: 4,
            warehouse_location: 'Shelf A',
          },
        ],
        meta: { total: 1, page: 1, pageSize: 10, pageCount: 1 },
      }),
    };
    const prisma = {
      inventoryStock: {
        findMany: jest.fn().mockResolvedValue([
          {
            catalog_item_id: CATALOG_ITEM,
            location_id: BIN_ID,
            quantity_on_hand: new Prisma.Decimal(3),
            quantity_reserved: new Prisma.Decimal(0),
            location: { name: 'Shelf A', code: 'A-01' },
          },
        ]),
      },
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_A),
      getAuthenticatedUser: jest
        .fn()
        .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
    };
    const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE) };
    const service = new McpStockReadService(
      {} as CatalogService,
      inventoryService as unknown as InventoryService,
      prisma as unknown as PrismaService,
      siteContext as unknown as SiteContextService,
      tenantContext as unknown as TenantContextService,
      {} as VehicleStockReportsService,
    );

    const result = await service.searchParts({ query: 'filter' });
    if (!('data' in result)) throw new Error('expected a data result');

    expect(result.data[0]).toMatchObject({
      catalog_item_id: CATALOG_ITEM,
      bin_id: BIN_ID,
      bin_label: 'Shelf A',
    });
  });

  it('returns catalog_item_id and per-bin levels for get_stock_level by SKU', async () => {
    const inventoryService = {
      checkAvailability: jest.fn().mockResolvedValue({
        sku: 'FILTER-DEMO-01',
        name: 'Oil filter',
        brand: 'Demo',
        quantity_on_hand: 3,
        quantity_reserved: 0,
        quantity_available: 3,
        is_superseded: false,
      }),
    };
    const prisma = {
      catalogItem: {
        findFirst: jest.fn().mockResolvedValue({ id: CATALOG_ITEM }),
      },
      inventoryStock: {
        findMany: jest.fn().mockResolvedValue([
          {
            catalog_item_id: CATALOG_ITEM,
            location_id: BIN_ID,
            quantity_on_hand: new Prisma.Decimal(3),
            quantity_reserved: new Prisma.Decimal(0),
            location: { name: 'Shelf A', code: 'A-01' },
          },
        ]),
      },
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_A),
    };
    const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE) };
    const service = new McpStockReadService(
      {} as CatalogService,
      inventoryService as unknown as InventoryService,
      prisma as unknown as PrismaService,
      siteContext as unknown as SiteContextService,
      tenantContext as unknown as TenantContextService,
      {} as VehicleStockReportsService,
    );

    const result = await service.getStockLevel({ sku: 'FILTER-DEMO-01' });

    expect(result).toMatchObject({
      catalog_item_id: CATALOG_ITEM,
      bin_id: BIN_ID,
      bins: [
        {
          location_id: BIN_ID,
          quantity_on_hand: 3,
          quantity_available: 3,
        },
      ],
    });
  });

  describe('get_stock_level id+sku (AUT-2559)', () => {
    const OTHER_ITEM = '99999999-9999-4999-8999-999999999999';
    const build = (skuMatchId: string | null) => {
      const inventoryService = {
        findBySku: jest
          .fn()
          .mockResolvedValue(skuMatchId ? { id: skuMatchId } : null),
        checkAvailability: jest.fn().mockResolvedValue({
          sku: 'FILTER-DEMO-01',
          name: 'Oil filter',
          brand: 'Demo',
          quantity_on_hand: 3,
          quantity_reserved: 0,
          quantity_available: 3,
          is_superseded: false,
        }),
      };
      const prisma = {
        catalogItem: {
          findFirst: jest.fn().mockResolvedValue({ id: CATALOG_ITEM }),
        },
        inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const service = new McpStockReadService(
        {} as CatalogService,
        inventoryService as unknown as InventoryService,
        prisma as unknown as PrismaService,
        {
          getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE),
        } as unknown as SiteContextService,
        {
          getTenantId: jest.fn().mockResolvedValue(TENANT_A),
        } as unknown as TenantContextService,
        {} as VehicleStockReportsService,
      );
      return { service, inventoryService };
    };

    it('rejects a contradicting id and sku with MCP_ARGUMENT_CONFLICT', async () => {
      const { service, inventoryService } = build(OTHER_ITEM);

      const call = service.getStockLevel({
        catalog_item_id: CATALOG_ITEM,
        sku: 'FILTER-DEMO-01',
      });

      await expect(call).rejects.toBeInstanceOf(BadRequestException);
      await expect(call).rejects.toMatchObject({
        response: { code: 'MCP_ARGUMENT_CONFLICT' },
      });
      expect(inventoryService.checkAvailability).not.toHaveBeenCalled();
    });

    it('rejects id with an unknown sku instead of picking one', async () => {
      const { service } = build(null);

      await expect(
        service.getStockLevel({ catalog_item_id: CATALOG_ITEM, sku: 'NOPE' }),
      ).rejects.toMatchObject({
        response: { code: 'MCP_ARGUMENT_CONFLICT' },
      });
    });

    it('succeeds when id and sku mean the same part', async () => {
      const { service } = build(CATALOG_ITEM);

      await expect(
        service.getStockLevel({
          catalog_item_id: CATALOG_ITEM,
          sku: ' filter-demo-01 ',
        }),
      ).resolves.toMatchObject({ catalog_item_id: CATALOG_ITEM });
    });
  });

  it('enriches workshop catalog search parts with catalog_item_id and bin_id', async () => {
    const catalogService = {
      search: jest.fn().mockResolvedValue({
        labor: [],
        parts: [
          {
            id: CATALOG_ITEM,
            supplierPartNumber: 'FILTER-DEMO-01',
            oemNumber: null,
            description: 'Oil filter',
            brand: 'Demo',
            quantityOnHand: 3,
            binLocation: 'A-01',
            costPrice: 1,
            retailPrice: 2,
          },
          {
            id: MASTER_PART_ID,
            supplierPartNumber: 'MASTER-01',
            oemNumber: 'OEM-1',
            description: 'Master part',
            brand: 'Demo',
            quantityOnHand: 0,
            binLocation: null,
            costPrice: null,
            retailPrice: null,
          },
        ],
        meta: { laborCount: 0, partCount: 2, limit: 25 },
      }),
    };
    const prisma = {
      catalogItem: {
        findMany: jest.fn().mockResolvedValue([{ id: CATALOG_ITEM }]),
      },
      inventoryStock: {
        findMany: jest.fn().mockResolvedValue([
          {
            catalog_item_id: CATALOG_ITEM,
            location_id: BIN_ID,
            quantity_on_hand: new Prisma.Decimal(3),
            quantity_reserved: new Prisma.Decimal(0),
            location: { name: 'Shelf A', code: 'A-01' },
          },
        ]),
      },
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_A),
    };
    const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE) };
    const service = new McpStockReadService(
      catalogService as unknown as CatalogService,
      {} as InventoryService,
      prisma as unknown as PrismaService,
      siteContext as unknown as SiteContextService,
      tenantContext as unknown as TenantContextService,
      {} as VehicleStockReportsService,
    );

    const result = await service.searchParts({
      query: 'filter',
      workshop_order_id: WORKSHOP_ORDER,
    });
    if (!('parts' in result)) throw new Error('expected a parts result');

    expect(catalogService.search).toHaveBeenCalledWith(
      'filter',
      WORKSHOP_ORDER,
    );
    expect(result.parts[0]).toMatchObject({
      catalog_item_id: CATALOG_ITEM,
      bin_id: BIN_ID,
      bin_label: 'Shelf A',
    });
    expect(result.parts[1]).toMatchObject({
      catalog_item_id: null,
      bin_id: null,
      bin_label: null,
    });
  });

  it('skips catalog item lookup when workshop catalog search returns no parts', async () => {
    const catalogService = {
      search: jest.fn().mockResolvedValue({
        labor: [],
        parts: [],
        meta: { laborCount: 0, partCount: 0, limit: 25 },
      }),
    };
    const prisma = {
      catalogItem: { findMany: jest.fn() },
      inventoryStock: { findMany: jest.fn() },
    };
    const tenantContext = {
      getTenantId: jest.fn().mockResolvedValue(TENANT_A),
    };
    const siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE) };
    const service = new McpStockReadService(
      catalogService as unknown as CatalogService,
      {} as InventoryService,
      prisma as unknown as PrismaService,
      siteContext as unknown as SiteContextService,
      tenantContext as unknown as TenantContextService,
      {} as VehicleStockReportsService,
    );

    const result = await service.searchParts({
      query: 'filter',
      workshop_order_id: WORKSHOP_ORDER,
    });
    if (!('parts' in result)) throw new Error('expected a parts result');

    expect(result.parts).toEqual([]);
    expect(prisma.catalogItem.findMany).not.toHaveBeenCalled();
    expect(prisma.inventoryStock.findMany).not.toHaveBeenCalled();
  });
});

describe('McpStockReadService AUT-461 stock reports', () => {
  let service: McpStockReadService;
  let siteContext: { getSiteId: jest.Mock };
  let stockReports: { stockAge: jest.Mock; margin: jest.Mock };
  let role: string;
  const withRole = () =>
    ({
      getAuthenticatedUser: () => ({ role }),
      getTenantId: () => Promise.resolve(TENANT_A),
    }) as unknown as TenantContextService;

  const build = () => {
    const unused = {} as never;
    return new McpStockReadService(
      unused,
      unused,
      unused,
      siteContext as unknown as SiteContextService,
      withRole(),
      stockReports as unknown as VehicleStockReportsService,
    );
  };

  beforeEach(() => {
    role = 'ADMIN';
    siteContext = { getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE) };
    stockReports = {
      stockAge: jest.fn().mockResolvedValue(emptyStockAge),
      margin: jest.fn().mockResolvedValue(emptyMargin),
    };
    service = build();
  });

  it('AUT-1714: omits cost_basis and over_90_cost_basis for SALES, keeps them for ADMIN', async () => {
    stockReports.stockAge.mockResolvedValue({
      ...emptyStockAge,
      data: [
        {
          id: 'v1',
          make: 'Volvo',
          model: 'V60',
          year: 2021,
          vin: null,
          plate: null,
          inventory_role: 'USED',
          stock_status: 'IN_STOCK',
          days_in_stock: 100,
          missing_stock_in_date: false,
          stock_in_date: null,
          age_bucket: '91_180',
          cost_basis: '23500.00',
          asking_price: '26000.00',
          location: null,
        },
      ],
      summary: { ...emptyStockAge.summary, over_90_cost_basis: '23500.00' },
    });
    expect(JSON.stringify(await service.vehicleStockAgeReport({}))).toContain(
      '23500.00',
    );
    role = 'SALES';
    const sales = await build().vehicleStockAgeReport({});
    expect(JSON.stringify(sales)).not.toContain('23500');
    expect(sales.data[0]).toMatchObject({ id: 'v1', asking_price: '26000.00' });
  });

  it('reports the dealer stock age of the active site when no site is given', async () => {
    const report = await service.vehicleStockAgeReport({});

    expect(stockReports.stockAge).toHaveBeenCalledWith({
      inventory_role: undefined,
      stock_status: undefined,
      bucket: undefined,
      siteId: SITE_ACTIVE,
      stockReceivedFrom: undefined,
      stockReceivedTo: undefined,
      offset: 0,
      limit: 10,
    });
    expect(report).toMatchObject({
      site_id: SITE_ACTIVE,
      period: null,
      meta: { total: 0, page_size: 10, next_cursor: null },
    });
  });

  it('limits the stock age report to the stock-in window and an authorized site', async () => {
    const report = await service.vehicleStockAgeReport({
      from: '2026-07-01',
      to: '2026-07-31',
      site_id: SITE_REQUESTED,
    });

    expect(siteContext.getSiteId).not.toHaveBeenCalled();
    expect(stockReports.stockAge).toHaveBeenCalledWith(
      expect.objectContaining({
        siteId: SITE_REQUESTED,
        stockReceivedFrom: '2026-07-01',
        stockReceivedTo: '2026-07-31',
      }),
    );
    expect(report.period).toEqual({ from: '2026-07-01', to: '2026-07-31' });
  });

  it('pages the stock age report by pageSize from an opaque cursor', async () => {
    stockReports.stockAge.mockResolvedValue({
      ...emptyStockAge,
      meta: { ...emptyStockAge.meta, total: 60 },
    });

    const report = await service.vehicleStockAgeReport({
      pageSize: 25,
      cursor: encodeMcpCursor(25),
    });

    expect(stockReports.stockAge).toHaveBeenCalledWith(
      expect.objectContaining({ offset: 25, limit: 25 }),
    );
    expect(report.meta).toMatchObject({ total: 60, page_size: 25 });
    expect(report.meta.next_cursor).toEqual(expect.any(String));
  });

  it('caps the stock age page at 25 rows even if a larger pageSize reaches the service', async () => {
    await service.vehicleStockAgeReport({ pageSize: 30 });

    expect(stockReports.stockAge).toHaveBeenCalledWith(
      expect.objectContaining({ limit: 25 }),
    );
  });

  it('reports the invoiced margins of a period for the active site and pages them by pageSize', async () => {
    stockReports.margin.mockResolvedValue({
      ...emptyMargin,
      meta: { ...emptyMargin.meta, total: 26 },
    });

    const report = await service.vehicleStockMarginReport({
      from: '2026-10-01',
      to: '2026-10-31',
      pageSize: 25,
    });

    expect(stockReports.margin).toHaveBeenCalledWith({
      from: '2026-10-01',
      to: '2026-10-31',
      siteId: SITE_ACTIVE,
      offset: 0,
      limit: 25,
    });
    expect(report).toMatchObject({
      site_id: SITE_ACTIVE,
      period: { from: '2026-10-01', to: '2026-10-31' },
    });
    expect(report.meta.next_cursor).toEqual(expect.any(String));
  });

  it('caps the margin page at 25 rows and passes a requested site through', async () => {
    await service.vehicleStockMarginReport({
      from: '2026-10-01',
      to: '2026-10-31',
      site_id: SITE_REQUESTED,
      pageSize: 40,
    });

    expect(stockReports.margin).toHaveBeenCalledWith(
      expect.objectContaining({ siteId: SITE_REQUESTED, limit: 25 }),
    );
    expect(siteContext.getSiteId).not.toHaveBeenCalled();
  });
});

describe('McpStockReadService search_parts fractional stock (AUT-2552)', () => {
  const ids = [
    '00000000-0000-4000-8000-0000000000d1',
    '00000000-0000-4000-8000-0000000000d2',
    '00000000-0000-4000-8000-0000000000d3',
  ];
  const row = (id: string, unit: string, quantity: number) => ({
    id,
    sku: `QA24-R8-${id.slice(-2)}`,
    name: 'Motoroel',
    brand: 'Demo',
    brand_id: 1,
    price: 10,
    status: 'IN_STOCK',
    quantity_available: quantity,
    unit,
    warehouse_location: 'Shelf A',
  });

  it('returns 2.5 with unit l and passes the registered output schema', async () => {
    const inventoryService = {
      findAll: jest.fn().mockResolvedValue({
        data: [
          row(ids[0], 'l', 2.5),
          row(ids[1], 'pcs', 2.5),
          row(ids[2], 'Stk', 3),
        ],
        meta: { total: 3, page: 1, pageSize: 10, pageCount: 1 },
      }),
    };
    const prisma = {
      inventoryStock: {
        findMany: jest.fn().mockResolvedValue([
          {
            catalog_item_id: ids[0],
            location_id: BIN_ID,
            quantity_on_hand: new Prisma.Decimal('0.3'),
            quantity_reserved: new Prisma.Decimal('0.1'),
            location: { name: 'Shelf A', code: 'A-01' },
          },
        ]),
      },
    };
    const service = new McpStockReadService(
      {} as CatalogService,
      inventoryService as unknown as InventoryService,
      prisma as unknown as PrismaService,
      {
        getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE),
      } as unknown as SiteContextService,
      {
        getTenantId: jest.fn().mockResolvedValue(TENANT_A),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'ADMIN', userId: 'u1' }),
      } as unknown as TenantContextService,
      {} as VehicleStockReportsService,
    );

    const result = await service.searchParts({ query: 'QA24-R8' });
    if (!('data' in result)) throw new Error('expected a data result');

    expect(result.data).toHaveLength(3);
    expect(result.data[0]).toMatchObject({
      quantity_available: 2.5,
      unit: 'l',
    });
    const parsed = mcpToolOutputSchemas.search_parts.safeParse(result);
    expect(parsed.error?.issues).toBeUndefined();
    expect(parsed.success).toBe(true);
  });

  it('omits purchase price fields from searchParts inventory branch when caller lacks stock.cost.read (S11)', async () => {
    const inventoryService = {
      findAll: jest.fn().mockResolvedValue({
        data: [
          {
            id: CATALOG_ITEM,
            sku: 'FILTER-1',
            name: 'Oil Filter',
            cost_price: '12.50',
            vendor_costs: [{ vendor_id: 'v1', cost_price: '12.50' }],
          },
        ],
        meta: { total: 1, page: 1, pageSize: 10 },
      }),
    };
    const prisma = {
      inventoryStock: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const permissionResolver = {
      resolve: jest.fn().mockResolvedValue({
        role: 'SALES',
        permissions: new Set(['stock.read']),
      }),
    };
    const service = new McpStockReadService(
      {} as CatalogService,
      inventoryService as unknown as InventoryService,
      prisma as unknown as PrismaService,
      {
        getSiteId: jest.fn().mockResolvedValue(SITE_ACTIVE),
      } as unknown as SiteContextService,
      {
        getTenantId: jest.fn().mockResolvedValue(TENANT_A),
        getAuthenticatedUser: jest
          .fn()
          .mockReturnValue({ role: 'SALES', userId: 'u-sales' }),
      } as unknown as TenantContextService,
      {} as VehicleStockReportsService,
      permissionResolver as never,
    );

    const result = await service.searchParts({ query: 'filter' });
    if (!('data' in result)) throw new Error('expected a data result');
    expect(result.data[0]).not.toHaveProperty('cost_price');
    expect(result.data[0]).not.toHaveProperty('vendor_costs');
  });
});
