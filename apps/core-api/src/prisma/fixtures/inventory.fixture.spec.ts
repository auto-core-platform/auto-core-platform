import { describe, expect, it, vi } from 'vitest';
import { seedInventory } from './inventory.fixture.js';

describe('seedInventory', () => {
  const createMockPrisma = () => ({
    storageLocation: {
      findFirst: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        id: `loc-${data.code}`,
        site_id: data.site_id,
        ...data,
      })),
      findMany: vi.fn().mockResolvedValue([]),
    },
    catalogItem: {
      upsert: vi.fn().mockImplementation(async ({ create }) => ({
        id: `part-${create.sku}`,
        ...create,
      })),
      update: vi.fn().mockResolvedValue({}),
    },
    inventoryTransaction: {
      findFirst: vi.fn().mockResolvedValue(null),
      createMany: vi.fn().mockResolvedValue({ count: 10 }),
    },
    inventoryStock: {
      createMany: vi.fn().mockResolvedValue({ count: 10 }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({}),
    },
  });

  const foundation = {
    defaultTenant: { id: 'tenant-1' } as any,
    defaultLegalEntity: { id: 'le-1' } as any,
    mainSite: { id: 'site-main' } as any,
    grzSite: { id: 'site-grz' } as any,
    systemLocations: [],
  };

  const finance = {
    defaultRevenueGroup: { id: 1 } as any,
    revenueGroups: [],
    financeSettings: {} as any,
  };

  const brands = [
    {
      id: 1,
      name: 'Volkswagen',
      isPartManufacturer: true,
      isVehicleMake: true,
    },
    { id: 2, name: 'Bosch', isPartManufacturer: true, isVehicleMake: false },
  ];

  it('upserts supersession items and batches 47 auto parts via upsert', async () => {
    const mockPrisma: any = createMockPrisma();

    const result = await seedInventory(
      mockPrisma,
      foundation,
      finance,
      brands as any,
    );

    expect(result.locations).toHaveLength(3);
    expect(result.partA.sku).toBe('06J-115-403-C');
    expect(result.partB.sku).toBe('06J-115-403-Q');
    expect(result.partC.sku).toBe('06J-115-561-B');
    expect(result.otherParts).toHaveLength(47);

    expect(mockPrisma.catalogItem.upsert).toHaveBeenCalledTimes(50);

    const batchPartsPayload = mockPrisma.catalogItem.upsert.mock.calls
      .slice(3)
      .map((call: any) => call[0].create);
    expect(batchPartsPayload).toHaveLength(47);
    expect(batchPartsPayload[0].sku).toBe('OF-1001-VOL');
    expect(batchPartsPayload[0].cost_price).toBe(11);
    expect(batchPartsPayload[0].retail_price).toBe(61);

    expect(mockPrisma.inventoryTransaction.createMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.inventoryStock.createMany).toHaveBeenCalledTimes(1);
  });

  it('names the demo warehouses in German', async () => {
    const mockPrisma: any = createMockPrisma();

    const result = await seedInventory(
      mockPrisma,
      foundation,
      finance,
      brands as any,
    );

    expect(result.locations.map((l: any) => l.name)).toEqual([
      'Hauptlager (Wien)',
      'Reifenhotel (Keller)',
      'Werkstattlager (Graz)',
    ]);
    expect(result.locations.map((l: any) => l.code)).toEqual([
      'WH-VIE-01',
      'WH-TIRE-01',
      'WH-GRZ-01',
    ]);
  });

  it('books all demo stock on bins, never on warehouses', async () => {
    const mockPrisma: any = createMockPrisma();

    const result = await seedInventory(
      mockPrisma,
      foundation,
      finance,
      brands as any,
    );

    const warehouseIds = new Set(result.locations.map((l) => l.id));
    const binIds = new Set(
      mockPrisma.storageLocation.create.mock.calls
        .map((call: any) => call[0].data)
        .filter((create: any) => create.type === 'bin')
        .map((create: any) => `loc-${create.code}`),
    );
    expect(binIds.size).toBe(3);

    const stock = mockPrisma.inventoryStock.createMany.mock.calls[0][0].data;
    const ledger =
      mockPrisma.inventoryTransaction.createMany.mock.calls[0][0].data;
    expect(stock.length).toBeGreaterThan(0);
    for (const row of [...stock, ...ledger]) {
      expect(warehouseIds.has(row.location_id)).toBe(false);
      expect(binIds.has(row.location_id)).toBe(true);
    }
  });

  it('produces completely deterministic catalog items and stock across multiple seed runs', async () => {
    const run1Prisma: any = createMockPrisma();
    const run2Prisma: any = createMockPrisma();

    await seedInventory(run1Prisma, foundation, finance, brands as any);
    await seedInventory(run2Prisma, foundation, finance, brands as any);

    const run1Parts = run1Prisma.catalogItem.upsert.mock.calls
      .slice(3)
      .map((call: any) => call[0].create);
    const run2Parts = run2Prisma.catalogItem.upsert.mock.calls
      .slice(3)
      .map((call: any) => call[0].create);
    expect(run1Parts).toEqual(run2Parts);

    const run1Tx =
      run1Prisma.inventoryTransaction.createMany.mock.calls[0][0].data;
    const run2Tx =
      run2Prisma.inventoryTransaction.createMany.mock.calls[0][0].data;
    expect(run1Tx).toEqual(run2Tx);

    const run1Stock =
      run1Prisma.inventoryStock.createMany.mock.calls[0][0].data;
    const run2Stock =
      run2Prisma.inventoryStock.createMany.mock.calls[0][0].data;
    expect(run1Stock).toEqual(run2Stock);
  });

  it('on a re-run books nothing new and re-bins legacy warehouse stock with a ledger transfer', async () => {
    const mockPrisma: any = createMockPrisma();
    mockPrisma.inventoryTransaction.findFirst.mockResolvedValueOnce({
      id: 'existing-tx',
    });
    mockPrisma.inventoryStock.findMany.mockImplementation(
      async ({ where }: any) =>
        where.location_id === 'loc-WH-VIE-01'
          ? [
              {
                id: 'stock-1',
                site_id: 'site-main',
                catalog_item_id: 'part-x',
                quantity_on_hand: 3,
              },
            ]
          : [],
    );

    await seedInventory(mockPrisma, foundation, finance, brands as any);

    expect(mockPrisma.inventoryStock.createMany).not.toHaveBeenCalled();
    const ledgerCalls = mockPrisma.inventoryTransaction.createMany.mock.calls;
    expect(ledgerCalls).toHaveLength(1);
    expect(
      ledgerCalls[0][0].data.map((r: any) => [
        r.location_id,
        r.quantity,
        r.type,
      ]),
    ).toEqual([
      ['loc-WH-VIE-01', -3, 'TRANSFER_OUT'],
      ['loc-WH-VIE-01-BIN-01', 3, 'TRANSFER_IN'],
    ]);
    expect(mockPrisma.inventoryStock.update).toHaveBeenCalledWith({
      where: { id: 'stock-1' },
      data: { location_id: 'loc-WH-VIE-01-BIN-01', quantity_reserved: 0 },
    });
  });

  it('seeds no reserved quantity without a reservation row behind it', async () => {
    const mockPrisma: any = createMockPrisma();
    await seedInventory(mockPrisma, foundation, finance, brands as any);
    const stock = mockPrisma.inventoryStock.createMany.mock.calls[0][0].data;
    expect(stock.every((row: any) => row.quantity_reserved === 0)).toBe(true);
  });

  it('throws an error if no part manufacturer brands are provided', async () => {
    const mockPrisma: any = createMockPrisma();
    const noPartBrands = [
      { id: 3, name: 'Tesla', isPartManufacturer: false, isVehicleMake: true },
    ];

    await expect(
      seedInventory(mockPrisma, foundation, finance, noPartBrands as any),
    ).rejects.toThrow(
      'No part manufacturer brands available for inventory seeding',
    );
  });
});
