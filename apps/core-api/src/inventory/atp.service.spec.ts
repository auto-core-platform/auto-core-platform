import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest';
import {
  ConflictException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { LocationType, Prisma } from '@prisma/client';
import { AtpService } from './atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';

describe('AtpService', () => {
  let service: AtpService;
  let prisma: {
    inventoryStock: { findFirst: Mock };
    partsReservation: { findMany: Mock };
    stockTransferReservation: { aggregate: Mock };
    salesOrderItemPick: { aggregate: Mock };
    salesOrderItemReservation: { aggregate: Mock };
    $executeRaw: Mock<(...args: [TemplateStringsArray, ...unknown[]]) => Promise<number>
    >;
  };
  let transactionClient: typeof prisma;

  const TENANT_ID = 'tenant-1';
  const SITE_ID = 'site-1';
  const STOCK_ID = 'stock-1';
  const LOCATION_ID = 'location-1';

  beforeEach(async () => {
    prisma = {
      inventoryStock: { findFirst: vi.fn() },
      partsReservation: { findMany: vi.fn() },
      stockTransferReservation: {
        aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      },
      salesOrderItemPick: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: {
            quantity: null,
            released_quantity: null,
            consumed_quantity: null,
          },
        }),
      },
      salesOrderItemReservation: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { quantity: null } }),
      },
      $executeRaw: vi.fn(),
    };
    transactionClient = {
      inventoryStock: { findFirst: vi.fn() },
      partsReservation: { findMany: vi.fn() },
      stockTransferReservation: {
        aggregate: vi.fn().mockResolvedValue({ _sum: {} }),
      },
      salesOrderItemPick: {
        aggregate: vi.fn().mockResolvedValue({
          _sum: {
            quantity: null,
            released_quantity: null,
            consumed_quantity: null,
          },
        }),
      },
      salesOrderItemReservation: {
        aggregate: vi.fn().mockResolvedValue({ _sum: { quantity: null } }),
      },
      $executeRaw: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AtpService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: TenantContextService,
          useValue: { getTenantId: vi.fn().mockResolvedValue(TENANT_ID) },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: vi.fn().mockResolvedValue(SITE_ID) },
        },
      ],
    }).compile();

    service = module.get<AtpService>(AtpService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reserves a fractional quantity with a tenant/site/non-tote predicate', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('4.0'),
      quantity_reserved: new Prisma.Decimal('2.5'),
      catalog_item: { unit: 'l' },
    });
    prisma.$executeRaw.mockResolvedValue(1);

    await service.reserveOnHand({
      stockId: STOCK_ID,
      quantity: new Prisma.Decimal('1.5'),
    });

    expect(prisma.inventoryStock.findFirst).toHaveBeenCalledWith({
      where: {
        id: STOCK_ID,
        tenant_id: TENANT_ID,
        location: {
          tenant_id: TENANT_ID,
          site_id: SITE_ID,
          type: {
            notIn: [
              LocationType.staging_tote,
              LocationType.in_transit,
              LocationType.blocked,
            ],
          },
        },
      },
      select: {
        id: true,
        location_id: true,
        quantity_on_hand: true,
        quantity_reserved: true,
        catalog_item: { select: { unit: true } },
      },
    });
    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const [template, ...values] = prisma.$executeRaw.mock.calls[0];
    expect(Array.from(template).join(' ')).toContain(
      'stock.quantity_on_hand - stock.quantity_reserved >=',
    );
    expect(values).toContain(TENANT_ID);
    expect(values).toContain(STOCK_ID);
    expect(values.some((value) => String(value) === '1.5')).toBe(true);
  });

  it('returns a conflict when the conditional reservation update affects no rows', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('1'),
      quantity_reserved: new Prisma.Decimal('0'),
      catalog_item: { unit: 'l' },
    });
    prisma.$executeRaw.mockResolvedValue(0);

    await expect(
      service.reserveOnHand({ stockId: STOCK_ID, quantity: '1.1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  describe.each([
    [
      'reserveOnHand',
      (service: AtpService, quantity: number) =>
        service.reserveOnHand({ stockId: STOCK_ID, quantity }),
    ],
    [
      'deductOnHandForSale',
      (service: AtpService, quantity: number) =>
        service.deductOnHandForSale({
          stockId: STOCK_ID,
          quantity,
          tenantId: TENANT_ID,
          siteId: SITE_ID,
        }),
    ],
  ])('AUT-2553 whole-unit check in %s', (_name, run) => {
    const mockStock = (unit: string) => {
      prisma.inventoryStock.findFirst.mockResolvedValue({
        id: STOCK_ID,
        location_id: LOCATION_ID,
        quantity_on_hand: new Prisma.Decimal('10'),
        quantity_reserved: new Prisma.Decimal('0'),
        catalog_item: { unit },
      });
      prisma.$executeRaw.mockResolvedValue(1);
    };

    it.each(['pcs', 'set'])('rejects 0.5 %s without writing', async (unit) => {
      mockStock(unit);

      await expect(run(service, 0.5)).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
      expect(prisma.$executeRaw).not.toHaveBeenCalled();
    });

    it('accepts 2.5 l', async () => {
      mockStock('l');

      await run(service, 2.5);

      expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    });
  });

  it('releases reserved quantity with the inverse conditional predicate', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('4'),
      quantity_reserved: new Prisma.Decimal('2'),
      catalog_item: { unit: 'l' },
    });
    prisma.$executeRaw.mockResolvedValue(1);

    await service.releaseOnHand({ stockId: STOCK_ID, quantity: '1.5' });

    const [template, ...values] = prisma.$executeRaw.mock.calls[0];
    expect(Array.from(template).join(' ')).toContain(
      'SET quantity_reserved = quantity_reserved -',
    );
    expect(Array.from(template).join(' ')).toContain('quantity_reserved >=');
    expect(values.some((value) => String(value) === '1.5')).toBe(true);
  });

  it('deducts only free on-hand quantity with a tenant/site/non-tote predicate', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('4'),
      quantity_reserved: new Prisma.Decimal('1'),
      catalog_item: { unit: 'l' },
    });
    prisma.$executeRaw.mockResolvedValue(1);

    await service.deductOnHandForSale({
      stockId: STOCK_ID,
      quantity: new Prisma.Decimal('1.5'),
      tenantId: TENANT_ID,
      siteId: SITE_ID,
    });

    expect(prisma.$executeRaw).toHaveBeenCalledTimes(1);
    const [template, ...values] = prisma.$executeRaw.mock.calls[0];
    const sql = Array.from(template).join(' ');
    expect(sql).toContain('SET quantity_on_hand = quantity_on_hand -');
    expect(sql).toContain(
      'stock.quantity_on_hand - stock.quantity_reserved >=',
    );
    expect(sql).toContain('location.site_id =');
    expect(sql).toContain('location.type NOT IN');
    expect(values).toContain(LocationType.staging_tote);
    expect(values).toContain(LocationType.in_transit);
    expect(values).toContain(TENANT_ID);
    expect(values).toContain(SITE_ID);
    expect(values).toContain(STOCK_ID);
    expect(values.some((value) => String(value) === '1.5')).toBe(true);
  });

  it('returns a conflict when a sale deduction loses the free ATP race', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('1'),
      quantity_reserved: new Prisma.Decimal('0'),
      catalog_item: { unit: 'l' },
    });
    prisma.$executeRaw.mockResolvedValue(0);

    await expect(
      service.deductOnHandForSale({
        stockId: STOCK_ID,
        quantity: '1',
        tenantId: TENANT_ID,
        siteId: SITE_ID,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('uses the supplied transaction client for sale deductions', async () => {
    transactionClient.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('4'),
      quantity_reserved: new Prisma.Decimal('0'),
      catalog_item: { unit: 'l' },
    });
    transactionClient.$executeRaw.mockResolvedValue(1);

    await service.deductOnHandForSale(
      {
        stockId: STOCK_ID,
        quantity: '1.5',
        tenantId: TENANT_ID,
        siteId: SITE_ID,
      },
      transactionClient as never,
    );

    expect(transactionClient.$executeRaw).toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });

  it('fails sale deduction as an invariant error when canonical ATP is already negative', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('1'),
      quantity_reserved: new Prisma.Decimal('1.1'),
      catalog_item: { unit: 'l' },
    });
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(
      service.deductOnHandForSale({
        stockId: STOCK_ID,
        quantity: '0.1',
        tenantId: TENANT_ID,
        siteId: SITE_ID,
      }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('atp_negative'),
    );
  });

  it('fails closed when ATP is negative and logs structured invariant context', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('1'),
      quantity_reserved: new Prisma.Decimal('1.1'),
      catalog_item: { unit: 'l' },
    });
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(
      service.reserveOnHand({ stockId: STOCK_ID, quantity: '0.1' }),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(prisma.$executeRaw).not.toHaveBeenCalled();
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('atp_negative'),
    );
  });

  it('sums read-side availability as 0 for a bin reserved above on-hand instead of failing (AUT-3123)', () => {
    const loggerError = vi
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const totals = service.sumAtp(
      [
        { quantity_on_hand: '0', quantity_reserved: '2' },
        { quantity_on_hand: '5', quantity_reserved: '1' },
      ],
      { operation: 'inventory_list' },
    );

    expect(totals.quantityAvailable.toString()).toBe('4');
    expect(totals.quantityReserved.toString()).toBe('3');
    expect(totals.availabilityClamped).toBe(true);
    expect(loggerError).toHaveBeenCalledWith(
      expect.stringContaining('atp_negative'),
    );
  });

  it('reconciles reserved cache against active ON_HAND slices', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('3.5'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('1.5'),
        quantity_received: new Prisma.Decimal('0'),
      },
      {
        quantity: new Prisma.Decimal('2'),
        quantity_received: new Prisma.Decimal('0'),
      },
    ]);

    await expect(service.reconcileStock(STOCK_ID)).resolves.toBeUndefined();

    expect(prisma.partsReservation.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT_ID,
        kind: 'ON_HAND',
        status: 'OPEN',
        location_id: LOCATION_ID,
        location: {
          tenant_id: TENANT_ID,
          site_id: SITE_ID,
        },
        workshop_task_line_item: {
          tenant_id: TENANT_ID,
          catalog_item_id: 'item-1',
          workshop_task: {
            tenant_id: TENANT_ID,
            workshop_order: {
              tenant_id: TENANT_ID,
              site_id: SITE_ID,
            },
          },
        },
      },
      select: { quantity: true, quantity_received: true },
    });
  });

  it('counts open stock-transfer reservations as reserved (AUT-3548)', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('2'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([]);
    prisma.stockTransferReservation.aggregate.mockResolvedValue({
      _sum: { quantity: new Prisma.Decimal('2') },
    });

    await expect(service.reconcileStock(STOCK_ID)).resolves.toBeUndefined();

    expect(prisma.stockTransferReservation.aggregate).toHaveBeenCalledWith({
      where: {
        tenant_id: TENANT_ID,
        site_id: SITE_ID,
        location_id: LOCATION_ID,
        catalog_item_id: 'item-1',
        released_at: null,
      },
      _sum: { quantity: true },
    });
  });

  it('reconciles open workshop reservations plus open sales picks', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('5'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('2'),
        quantity_received: new Prisma.Decimal('0'),
      },
    ]);
    prisma.salesOrderItemPick.aggregate.mockResolvedValue({
      _sum: {
        quantity: new Prisma.Decimal('4'),
        released_quantity: new Prisma.Decimal('1'),
        consumed_quantity: new Prisma.Decimal('0'),
      },
    });

    await expect(service.reconcileStock(STOCK_ID)).resolves.toBeUndefined();

    expect(prisma.salesOrderItemPick.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: TENANT_ID,
          site_id: SITE_ID,
          pick_location_id: LOCATION_ID,
          catalog_item_id: 'item-1',
        },
      }),
    );
  });

  it('reports an invariant break when a sales pick is not reserved', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('2'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('2'),
        quantity_received: new Prisma.Decimal('0'),
      },
    ]);
    prisma.salesOrderItemPick.aggregate.mockResolvedValue({
      _sum: {
        quantity: new Prisma.Decimal('3'),
        released_quantity: new Prisma.Decimal('0'),
        consumed_quantity: new Prisma.Decimal('0'),
      },
    });

    await expect(service.reconcileStock(STOCK_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('throws an invariant error when reconciliation does not match', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('3.5'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('2'),
        quantity_received: new Prisma.Decimal('0'),
      },
    ]);

    await expect(service.reconcileStock(STOCK_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('reconciles only the remaining open commitment after partial staging', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('3'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('4'),
        quantity_received: new Prisma.Decimal('1'),
      },
    ]);

    await expect(service.reconcileStock(STOCK_ID)).resolves.toBeUndefined();
  });

  it('fails closed when an open reservation counter is negative', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('3'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('4'),
        quantity_received: new Prisma.Decimal('-1'),
      },
    ]);

    await expect(service.reconcileStock(STOCK_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('fails closed when an open reservation has received more than reserved', async () => {
    prisma.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      catalog_item_id: 'item-1',
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('10'),
      quantity_reserved: new Prisma.Decimal('0'),
      catalog_item: { unit: 'l' },
    });
    prisma.partsReservation.findMany.mockResolvedValue([
      {
        quantity: new Prisma.Decimal('4'),
        quantity_received: new Prisma.Decimal('5'),
      },
    ]);

    await expect(service.reconcileStock(STOCK_ID)).rejects.toBeInstanceOf(
      InternalServerErrorException,
    );
  });

  it('uses the supplied transaction client without opening a nested transaction', async () => {
    transactionClient.inventoryStock.findFirst.mockResolvedValue({
      id: STOCK_ID,
      location_id: LOCATION_ID,
      quantity_on_hand: new Prisma.Decimal('4'),
      quantity_reserved: new Prisma.Decimal('0'),
      catalog_item: { unit: 'l' },
    });
    transactionClient.$executeRaw.mockResolvedValue(1);

    await service.reserveOnHand(
      { stockId: STOCK_ID, quantity: '1.5' },
      transactionClient as never,
    );

    expect(transactionClient.inventoryStock.findFirst).toHaveBeenCalled();
    expect(transactionClient.$executeRaw).toHaveBeenCalled();
    expect(prisma.inventoryStock.findFirst).not.toHaveBeenCalled();
    expect(prisma.$executeRaw).not.toHaveBeenCalled();
  });
});
