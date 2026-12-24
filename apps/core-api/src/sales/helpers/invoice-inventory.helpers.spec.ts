import { ConflictException } from '@nestjs/common';
import { LocationType, Prisma, TransactionType } from '@prisma/client';
import type { AtpService } from '../../inventory/atp.service.js';
import { processSaleInventoryDeduction } from './invoice-inventory.helpers.js';

describe('invoice-inventory.helpers', () => {
  const tx = {
    $queryRaw: jest.fn(),
    inventoryStock: {
      findMany: jest.fn(),
    },
    catalogItem: {
      findFirst: jest.fn(),
    },
    inventoryTransaction: {
      createMany: jest.fn(),
      createManyAndReturn: jest.fn(),
    },
  };

  const atpService = {
    calculateAtp: jest.fn(
      (stock: {
        quantity_on_hand: Prisma.Decimal;
        quantity_reserved: Prisma.Decimal;
      }) => ({
        quantityAvailable: new Prisma.Decimal(stock.quantity_on_hand).sub(
          stock.quantity_reserved,
        ),
      }),
    ),
    deductOnHandForSale: jest.fn(),
  } as unknown as AtpService;

  const baseParams = {
    tx: tx as never,
    tenantId: 'tenant-1',
    siteId: 'site-1',
    invoiceNumber: 'RE-2026-0001',
    atpService,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([]);
    tx.inventoryStock.findMany.mockResolvedValue([]);
    tx.catalogItem.findFirst.mockResolvedValue({ sku: 'OF-1' });
    jest.mocked(atpService.deductOnHandForSale).mockResolvedValue(undefined);
  });

  it('deducts free ATP and records SALE_ISSUE inventory transactions', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal(5),
        quantity_reserved: new Prisma.Decimal(2),
      },
    ]);

    await processSaleInventoryDeduction({
      ...baseParams,
      createdByUserId: 'user-1',
      invoiceItems: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: new Prisma.Decimal(2),
        } as never,
      ],
    });

    expect(atpService.deductOnHandForSale).toHaveBeenCalledWith(
      {
        stockId: 'stock-1',
        quantity: new Prisma.Decimal(2),
        tenantId: 'tenant-1',
        siteId: 'site-1',
      },
      tx,
    );
    expect(tx.inventoryTransaction.createMany).toHaveBeenCalledWith({
      data: [
        {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          item_id: 'catalog-1',
          location_id: 'loc-1',
          quantity: new Prisma.Decimal(-2),
          type: TransactionType.SALE_ISSUE,
          reference_id: 'RE-2026-0001',
          created_by_user_id: 'user-1',
        },
      ],
    });
  });

  it('does not sell reserved quantity when free ATP is insufficient', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal(2),
        quantity_reserved: new Prisma.Decimal(2),
      },
    ]);

    await expect(
      processSaleInventoryDeduction({
        ...baseParams,
        invoiceItems: [
          {
            catalog_item_id: 'catalog-1',
            description: 'Filter',
            quantity: new Prisma.Decimal(1),
          } as never,
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(atpService.deductOnHandForSale).not.toHaveBeenCalled();
    expect(tx.inventoryTransaction.createMany).not.toHaveBeenCalled();
  });

  it('answers a shortage with the part number, the need of all its lines and the availability (AUT-3359)', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal(22),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ]);
    const line = (id: string, quantity: number, catalogItemId = 'catalog-1') =>
      ({
        id,
        catalog_item_id: catalogItemId,
        description: 'Filter',
        quantity: new Prisma.Decimal(quantity),
      }) as never;

    const refused = processSaleInventoryDeduction({
      ...baseParams,
      invoiceItems: [line('a', 20), line('b', 30), line('c', 50)],
    });

    await expect(refused).rejects.toMatchObject({
      response: {
        code: 'SALES_STOCK_INSUFFICIENT',
        itemNo: 'OF-1',
        requested: '100',
        available: '22',
      },
    });
    expect(tx.catalogItem.findFirst).toHaveBeenCalledWith({
      where: { id: 'catalog-1', tenant_id: 'tenant-1' },
      select: { sku: true },
    });
    expect(tx.inventoryStock.findMany).toHaveBeenCalledTimes(1);
    expect(tx.inventoryStock.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          location: expect.objectContaining({ site_id: 'site-1' }),
        }),
      }),
    );
    expect(atpService.deductOnHandForSale).not.toHaveBeenCalled();
  });

  it('excludes staging totes and in-transit locations from stock selection', async () => {
    const candidateStocks = [
      {
        id: 'stock-in-transit',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-000-in-transit',
        locationType: LocationType.in_transit,
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(0),
      },
      {
        id: 'stock-eligible',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-eligible',
        locationType: LocationType.bin,
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(0),
      },
      {
        id: 'stock-staging-tote',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-staging-tote',
        locationType: LocationType.staging_tote,
        quantity_on_hand: new Prisma.Decimal(1),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ];
    tx.inventoryStock.findMany.mockImplementation(
      (query: {
        where: {
          location: {
            type: { not?: LocationType; notIn?: LocationType[] };
          };
        };
      }) => {
        const excludedTypes = query.where.location.type.notIn ?? [
          query.where.location.type.not,
        ];
        return Promise.resolve(
          candidateStocks
            .filter((stock) => !excludedTypes.includes(stock.locationType))
            .map(({ locationType: _locationType, ...stock }) => stock),
        );
      },
    );

    await processSaleInventoryDeduction({
      ...baseParams,
      invoiceItems: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: new Prisma.Decimal(1),
        } as never,
      ],
    });

    expect(atpService.deductOnHandForSale).toHaveBeenCalledTimes(1);
    expect(atpService.deductOnHandForSale).toHaveBeenCalledWith(
      {
        stockId: 'stock-eligible',
        quantity: new Prisma.Decimal(1),
        tenantId: 'tenant-1',
        siteId: 'site-1',
      },
      tx,
    );
    expect(tx.inventoryStock.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        catalog_item_id: { in: ['catalog-1'] },
        location: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
        },
      },
      orderBy: [{ quantity_on_hand: 'desc' }, { location_id: 'asc' }],
    });
  });

  it('rolls back sale ledger creation when the conditional ATP deduction loses a race', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal(2),
        quantity_reserved: new Prisma.Decimal(0),
      },
    ]);
    jest
      .mocked(atpService.deductOnHandForSale)
      .mockRejectedValue(new ConflictException('Insufficient ATP'));

    await expect(
      processSaleInventoryDeduction({
        ...baseParams,
        invoiceItems: [
          {
            catalog_item_id: 'catalog-1',
            description: 'Filter',
            quantity: new Prisma.Decimal(2),
          } as never,
        ],
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.inventoryTransaction.createMany).not.toHaveBeenCalled();
  });

  it('splits a Decimal sale across eligible locations without selling reserved ATP', async () => {
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal('2.5'),
        quantity_reserved: new Prisma.Decimal('1.5'),
      },
      {
        id: 'stock-2',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-2',
        quantity_on_hand: new Prisma.Decimal('1.25'),
        quantity_reserved: new Prisma.Decimal('0.25'),
      },
    ]);

    await processSaleInventoryDeduction({
      ...baseParams,
      invoiceItems: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: new Prisma.Decimal('1.5'),
        } as never,
      ],
    });

    expect(atpService.deductOnHandForSale).toHaveBeenCalledTimes(2);
    expect(atpService.deductOnHandForSale).toHaveBeenNthCalledWith(
      1,
      {
        stockId: 'stock-1',
        quantity: new Prisma.Decimal('1'),
        tenantId: 'tenant-1',
        siteId: 'site-1',
      },
      tx,
    );
    expect(atpService.deductOnHandForSale).toHaveBeenNthCalledWith(
      2,
      {
        stockId: 'stock-2',
        quantity: new Prisma.Decimal('0.5'),
        tenantId: 'tenant-1',
        siteId: 'site-1',
      },
      tx,
    );
  });

  it('locks all sale stock rows canonically before applying deductions', async () => {
    const events: string[] = [];
    tx.$queryRaw.mockImplementation(async () => {
      events.push('lock');
      return [];
    });
    jest.mocked(atpService.deductOnHandForSale).mockImplementation(async () => {
      events.push('deduct');
    });
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-z',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-z',
        quantity_on_hand: new Prisma.Decimal('1'),
        quantity_reserved: new Prisma.Decimal('0'),
      },
      {
        id: 'stock-a',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-a',
        quantity_on_hand: new Prisma.Decimal('1'),
        quantity_reserved: new Prisma.Decimal('0'),
      },
    ]);

    await processSaleInventoryDeduction({
      ...baseParams,
      invoiceItems: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: new Prisma.Decimal('2'),
        } as never,
      ],
    });

    expect(events).toEqual(['lock', 'deduct', 'deduct']);
    const lockSql = tx.$queryRaw.mock.calls[0]?.[0] as readonly string[];
    expect(lockSql.join(' ')).toContain('FROM inventory_stocks');
    expect(lockSql.join(' ')).toContain('ORDER BY id');
  });

  it('skips non-catalog invoice lines', async () => {
    await processSaleInventoryDeduction({
      ...baseParams,
      invoiceItems: [
        {
          catalog_item_id: null,
          description: 'Labor',
          quantity: new Prisma.Decimal(1),
        } as never,
      ],
    });

    expect(tx.inventoryStock.findMany).not.toHaveBeenCalled();
    expect(tx.inventoryTransaction.createMany).not.toHaveBeenCalled();
  });

  it('locks valuation rows before locking sale stock rows to match LedgerService lock order', async () => {
    const events: string[] = [];
    const mockValuationService = {
      prepareAndLockBatch: jest.fn(async () => {
        events.push('lock-valuation');
        return {
          stampedCostBasisByIndex: [new Prisma.Decimal('12.5000')],
          commit: jest.fn(async () => {
            events.push('commit-valuation');
          }),
        };
      }),
    };
    tx.$queryRaw.mockImplementation(async () => {
      events.push('lock-stock');
      return [];
    });
    jest.mocked(atpService.deductOnHandForSale).mockImplementation(async () => {
      events.push('deduct-stock');
    });
    tx.inventoryTransaction.createManyAndReturn.mockImplementation(async () => {
      events.push('insert-transactions');
      return [{ seq: BigInt(42) }];
    });
    tx.inventoryStock.findMany.mockResolvedValue([
      {
        id: 'stock-1',
        catalog_item_id: 'catalog-1',
        location_id: 'loc-1',
        quantity_on_hand: new Prisma.Decimal('3'),
        quantity_reserved: new Prisma.Decimal('0'),
      },
    ]);

    await processSaleInventoryDeduction({
      ...baseParams,
      inventoryValuationService: mockValuationService as never,
      invoiceItems: [
        {
          catalog_item_id: 'catalog-1',
          description: 'Filter',
          quantity: new Prisma.Decimal('2'),
        } as never,
      ],
    });

    expect(events).toEqual([
      'lock-valuation',
      'lock-stock',
      'deduct-stock',
      'insert-transactions',
      'commit-valuation',
    ]);
  });
});
