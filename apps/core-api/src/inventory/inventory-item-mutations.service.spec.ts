import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import {
  LocationType,
  Prisma,
  StockAdjustmentReason,
  TransactionType,
} from '@prisma/client';
import { InventoryItemMutationsService } from './inventory-item-mutations.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LedgerService } from './ledger.service.js';
import { AuditService } from '../audit/audit.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { InventoryValuationService } from './inventory-valuation.service.js';
import { InventoryService } from './inventory.service.js';

describe('InventoryItemMutationsService', () => {
  let service: InventoryItemMutationsService;
  const ledgerService = { recordTransactions: jest.fn() };
  const auditService = { recordTenantMutation: jest.fn() };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
  };
  const siteContext = {
    listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
  };
  const valuationService = {
    resolveLastEk: jest.fn().mockResolvedValue(null),
  };
  const inventoryService = { createItem: jest.fn() };
  const tx = {
    catalogItem: {
      update: jest.fn(),
    },
    storageLocation: {
      findFirst: jest.fn(),
    },
    site: {
      findFirst: jest.fn(),
    },
    inventoryStock: {
      findFirst: jest.fn(),
    },
    partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
    stockTransferReservation: { findMany: jest.fn().mockResolvedValue([]) },
    inventoryTransaction: {
      findFirst: jest.fn().mockResolvedValue(null),
      findMany: jest.fn().mockResolvedValue([]),
    },
    purchaseReceipt: { findMany: jest.fn().mockResolvedValue([]) },
    $executeRaw: jest.fn(),
    stockTransferLine: { findFirst: jest.fn().mockResolvedValue(null) },
    purchaseOrderItem: { findFirst: jest.fn().mockResolvedValue(null) },
    workshopTaskLineItem: { findFirst: jest.fn().mockResolvedValue(null) },
    inventoryValuation: {
      findFirst: jest.fn(),
    },
  };
  const prisma = {
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
    catalogItem: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      update: jest.fn(),
    },
    brand: { findFirst: jest.fn() },
    revenueGroup: { findFirst: jest.fn() },
    user: { findFirst: jest.fn() },
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
    siteContext.listAuthorizedSiteIds.mockResolvedValue(['site-1']);
    valuationService.resolveLastEk.mockResolvedValue(null);
    tx.storageLocation.findFirst.mockResolvedValue({
      id: 'loc-1',
      site_id: 'site-1',
      type: LocationType.bin,
      name: 'Bin 1',
    });
    tx.site.findFirst.mockResolvedValue({ legal_entity_id: 'le-1' });
    tx.inventoryStock.findFirst.mockResolvedValue({
      quantity_on_hand: '5',
      location: { name: 'Bin 1' },
    });
    tx.inventoryValuation.findFirst.mockResolvedValue({
      average_unit_cost: '10.0000',
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InventoryItemMutationsService,
        { provide: PrismaService, useValue: prisma },
        { provide: LedgerService, useValue: ledgerService },
        { provide: AuditService, useValue: auditService },
        { provide: TenantContextService, useValue: tenantContext },
        { provide: SiteContextService, useValue: siteContext },
        { provide: InventoryValuationService, useValue: valuationService },
        { provide: InventoryService, useValue: inventoryService },
      ],
    }).compile();

    service = module.get(InventoryItemMutationsService);
  });

  it('rejects stock mutations for TECH role', async () => {
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'TECH' });

    await expect(
      service.receiveStock('item-1', { locationId: 'loc-1', quantity: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it.each(['TECH', 'SALES', 'MECHANIC'])(
    'rejects a revenue group change by role %s (AUT-2170)',
    async (role) => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role });

      await expect(
        service.updateItem('item-1', {
          sku: 'OLD',
          name: 'n',
          cost_price: 1,
          retail_price: 2,
          revenue_group_id: 2,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(tx.catalogItem.update).not.toHaveBeenCalled();
    },
  );

  it('records a manual receipt ledger entry and audit log in one transaction', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      cost_price: 5,
    });

    await service.receiveStock('item-1', { locationId: 'loc-1', quantity: 2 });

    expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          itemId: 'item-1',
          locationId: 'loc-1',
          quantity: 2,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: 'manual-receipt',
          valueSource: 'AVG',
        }),
      ],
      tx,
    );
    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'inventory.manual_receive' }),
      tx,
    );
  });

  describe('createItemWithInitialStock', () => {
    const dto = {
      sku: 'UIA-INV-0001',
      name: 'Bremsscheibe vorne',
      cost_price: 5,
      retail_price: 9,
      initial_stock: { locationId: 'loc-1', quantity: 2 },
    };

    it('creates the item and books the opening receipt in one transaction', async () => {
      inventoryService.createItem.mockResolvedValue({ id: 'item-new' });

      const result = await service.createItemWithInitialStock(dto);

      expect(result).toEqual({ id: 'item-new' });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(inventoryService.createItem).toHaveBeenCalledWith(
        expect.not.objectContaining({ initial_stock: expect.anything() }),
        tx,
      );
      expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            itemId: 'item-new',
            locationId: 'loc-1',
            quantity: 2,
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: 'manual-receipt',
            costBasis: 5,
          }),
        ],
        tx,
      );
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: 'item-new',
          source: 'inventory.manual_receive',
        }),
        tx,
      );
    });

    it('rejects opening stock for roles without the stock right (403)', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'TECH' });

      await expect(
        service.createItemWithInitialStock(dto),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects an opening quantity above the per-booking cap before any write', async () => {
      await expect(
        service.createItemWithInitialStock({
          ...dto,
          initial_stock: { locationId: 'loc-1', quantity: 100_001 },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a fractional opening quantity for a piece item before any write', async () => {
      const error = await service
        .createItemWithInitialStock({
          ...dto,
          initial_stock: { locationId: 'loc-1', quantity: 0.5 },
        })
        .catch((e: unknown) => e);

      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'STOCK_QUANTITY_NOT_WHOLE',
      });
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('does not keep the item when the receipt is refused (rollback via thrown error)', async () => {
      inventoryService.createItem.mockResolvedValue({ id: 'item-new' });
      ledgerService.recordTransactions.mockRejectedValueOnce(
        new BadRequestException('bad location'),
      );

      await expect(
        service.createItemWithInitialStock(dto),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
    });
  });

  it('rejects a fractional receipt for a piece item with STOCK_QUANTITY_NOT_WHOLE', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      unit: 'pcs',
    });

    const error = await service
      .receiveStock('item-1', { locationId: 'loc-1', quantity: 0.5 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_QUANTITY_NOT_WHOLE',
    });
    expect(prisma.catalogItem.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'item-1', tenant_id: 'tenant-1' },
      }),
    );
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('accepts a fractional receipt for a litre item', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1', unit: 'l' });

    await service.receiveStock('item-1', {
      locationId: 'loc-1',
      quantity: 0.5,
    });

    expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
      [expect.objectContaining({ itemId: 'item-1', quantity: 0.5 })],
      tx,
    );
  });

  it('books the automatic average (not cost_price) when no unit cost is entered', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      cost_price: 5,
    });

    await service.receiveStock('item-1', { locationId: 'loc-1', quantity: 2 });

    const [bookings] = ledgerService.recordTransactions.mock.calls[0] as [
      Array<{ costBasis: number | null }>,
    ];
    expect(bookings[0].costBasis).toBe(10);
  });

  it('books the last EK when no average exists and null when nothing is known', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
    tx.inventoryValuation.findFirst.mockResolvedValue(null);
    valuationService.resolveLastEk.mockResolvedValueOnce(
      new Prisma.Decimal('7.5'),
    );

    await service.receiveStock('item-1', { locationId: 'loc-1', quantity: 1 });
    await service.receiveStock('item-1', { locationId: 'loc-1', quantity: 1 });

    const calls = ledgerService.recordTransactions.mock.calls as Array<
      [Array<{ costBasis: number | null }>]
    >;
    expect(calls[0][0][0].costBasis).toBe(7.5);
    expect(calls[1][0][0].costBasis).toBeNull();
  });

  it('books an entered unit cost and reference on the receipt', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      cost_price: 5,
    });

    await service.receiveStock('item-1', {
      locationId: 'loc-1',
      quantity: 4,
      unitCost: 12.5,
      reference: 'LS-2024-17',
    });

    expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          costBasis: 12.5,
          referenceId: 'LS-2024-17',
        }),
      ],
      tx,
    );
  });

  it('rejects a fractional counted quantity for a piece item', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      unit: 'pcs',
    });

    await expect(
      service.adjustStock('item-1', {
        locationId: 'loc-1',
        countedQuantity: 2.5,
        expectedQuantity: 2,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      }),
    ).rejects.toMatchObject({
      response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
    });
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('rejects a fractional correction for a piece item', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({
      id: 'item-1',
      unit: 'Stk.',
    });

    await expect(
      service.adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: -0.5,
        reason: StockAdjustmentReason.SHRINKAGE,
      }),
    ).rejects.toMatchObject({
      response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
    });
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('records an adjustment with a stable ledger reference and audit reason', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });

    await service.adjustStock('item-1', {
      locationId: 'loc-1',
      quantity: -1,
      reason: StockAdjustmentReason.INVENTORY_COUNT,
      note: ' Cycle count ',
    });

    expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          type: TransactionType.ADJUSTMENT,
          referenceId: 'manual-adjustment',
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          note: 'Cycle count',
        }),
      ],
      tx,
    );
    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'inventory.adjustment',
        after: expect.objectContaining({
          reason: StockAdjustmentReason.INVENTORY_COUNT,
          note: 'Cycle count',
        }),
      }),
      tx,
    );
  });

  it('rejects a correction below zero with the on-hand quantity and no ids', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
    tx.inventoryStock.findFirst.mockResolvedValue({
      quantity_on_hand: '4',
      location: { name: 'Regal A, Fach 02' },
    });

    const error = await service
      .adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: -100,
        reason: StockAdjustmentReason.SHRINKAGE,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'STOCK_ADJUST_INSUFFICIENT_ON_HAND',
      message: 'Adjustment would take the bin below zero.',
      locationName: 'Regal A, Fach 02',
      available: '4',
    });
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('rejects a count of 0 below the reserved quantity and names the holding orders (13 on hand, 2 reserved)', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
    tx.inventoryStock.findFirst.mockResolvedValue({
      quantity_on_hand: '13',
      quantity_reserved: '2',
      location: { name: 'Regal A, Fach 02' },
    });
    tx.partsReservation.findMany.mockResolvedValue([
      {
        workshop_task_line_item: {
          workshop_task: {
            workshop_order: { id: 'wo-1', order_number: 'WO-1001' },
          },
        },
      },
    ]);
    tx.stockTransferReservation.findMany.mockResolvedValueOnce([
      { transfer: { transfer_number: 'TR-2026-0001' } },
    ]);

    const error = await service
      .adjustStock('item-1', {
        locationId: 'loc-1',
        countedQuantity: 0,
        expectedQuantity: 13,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual({
      code: 'STOCK_ADJUST_BELOW_RESERVED',
      message: 'Adjustment would take the bin below its reserved quantity.',
      locationName: 'Regal A, Fach 02',
      reserved: '2',
      orderNumbers: 'WO-1001, TR-2026-0001',
      orderIds: 'wo-1',
    });
    expect(tx.partsReservation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('rejects a loss that leaves less than the reserved quantity', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
    tx.inventoryStock.findFirst.mockResolvedValue({
      quantity_on_hand: '13',
      quantity_reserved: '2',
      location: { name: 'Regal A, Fach 02' },
    });
    tx.partsReservation.findMany.mockResolvedValue([]);

    const error = await service
      .adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: -12,
        reason: StockAdjustmentReason.SHRINKAGE,
      })
      .catch((e: unknown) => e);

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_ADJUST_BELOW_RESERVED',
      reserved: '2',
    });
    expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
  });

  it('answers a non-bin location with STOCK_LOCATION_NOT_STOCKABLE', async () => {
    prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
    tx.storageLocation.findFirst.mockResolvedValue({
      id: 'loc-1',
      site_id: 'site-1',
      type: LocationType.warehouse,
      name: 'Hauptlager',
    });

    const error = await service
      .adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: 1,
        reason: StockAdjustmentReason.FOUND,
      })
      .catch((e: unknown) => e);

    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_LOCATION_NOT_STOCKABLE',
    });
  });

  it('rejects zero adjustment quantity', async () => {
    const error = await service
      .adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: 0,
        reason: StockAdjustmentReason.INVENTORY_COUNT,
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_ADJUST_ZERO_QUANTITY',
    });
  });

  describe('count mode', () => {
    const base = {
      locationId: 'loc-1',
      reason: StockAdjustmentReason.INVENTORY_COUNT,
    };

    it('books counted minus on-hand as the ledger delta', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
      tx.inventoryStock.findFirst
        .mockResolvedValueOnce({
          quantity_on_hand: '8',
          location: { name: 'Bin 1' },
        })
        .mockResolvedValueOnce({
          quantity_on_hand: '8',
          location: { name: 'Bin 1' },
        })
        .mockResolvedValueOnce({
          quantity_on_hand: '6',
          location: { name: 'Bin 1' },
        });

      await service.adjustStock('item-1', {
        ...base,
        countedQuantity: 6,
        expectedQuantity: 8,
      });

      expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
        [expect.objectContaining({ quantity: -2, locationId: 'loc-1' })],
        tx,
      );
    });

    it('lets a whole count of a piece item repair fractional stock', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({
        id: 'item-1',
        unit: 'pcs',
      });
      const bin = { quantity_on_hand: '17.5', location: { name: 'Bin 1' } };
      tx.inventoryStock.findFirst
        .mockResolvedValueOnce(bin)
        .mockResolvedValueOnce(bin)
        .mockResolvedValueOnce({ ...bin, quantity_on_hand: '17' });

      await service.adjustStock('item-1', {
        ...base,
        countedQuantity: 17,
        expectedQuantity: 17.5,
      });

      expect(ledgerService.recordTransactions).toHaveBeenCalledWith(
        [expect.objectContaining({ quantity: -0.5, locationId: 'loc-1' })],
        tx,
      );
    });

    it('answers 409 with the current stock when the bin changed since opening', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
      tx.inventoryStock.findFirst.mockResolvedValue({
        quantity_on_hand: '7',
        location: { name: 'Bin 1' },
      });

      const error = await service
        .adjustStock('item-1', {
          ...base,
          countedQuantity: 6,
          expectedQuantity: 8,
        })
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'STOCK_ADJUST_COUNT_CONFLICT',
        locationName: 'Bin 1',
        available: '7',
      });
      expect(ledgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('names the bin in the 409 even when the bin has no stock row yet', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
      tx.inventoryStock.findFirst.mockResolvedValue(null);

      const error = await service
        .adjustStock('item-1', {
          ...base,
          countedQuantity: 2,
          expectedQuantity: 8,
        })
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'STOCK_ADJUST_COUNT_CONFLICT',
        locationName: 'Bin 1',
        available: '0',
      });
    });

    it('rolls back with 409 when a booking slips in after the check', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
      tx.inventoryStock.findFirst
        .mockResolvedValueOnce({
          quantity_on_hand: '8',
          location: { name: 'Bin 1' },
        })
        .mockResolvedValueOnce({
          quantity_on_hand: '8',
          location: { name: 'Bin 1' },
        })
        .mockResolvedValueOnce({
          quantity_on_hand: '5',
          location: { name: 'Bin 1' },
        });

      await expect(
        service.adjustStock('item-1', {
          ...base,
          countedQuantity: 6,
          expectedQuantity: 8,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rejects a count equal to the current stock as zero correction', async () => {
      prisma.catalogItem.findFirst.mockResolvedValue({ id: 'item-1' });
      tx.inventoryStock.findFirst.mockResolvedValue({
        quantity_on_hand: '8',
        location: { name: 'Bin 1' },
      });

      const error = await service
        .adjustStock('item-1', {
          ...base,
          countedQuantity: 8,
          expectedQuantity: 8,
        })
        .catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'STOCK_ADJUST_ZERO_QUANTITY',
      });
    });

    it('rejects mixing quantity with countedQuantity and a count without expectedQuantity', async () => {
      await expect(
        service.adjustStock('item-1', {
          ...base,
          quantity: 1,
          countedQuantity: 6,
          expectedQuantity: 8,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.adjustStock('item-1', { ...base, countedQuantity: 6 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it.each([
      [
        'both quantities',
        { quantity: -1, countedQuantity: 3, expectedQuantity: 8 },
        'STOCK_ADJUST_BOTH_GIVEN',
      ],
      ['no quantity', {}, 'STOCK_ADJUST_QUANTITY_REQUIRED'],
      [
        'count without expectedQuantity',
        { countedQuantity: 3 },
        'STOCK_ADJUST_EXPECTED_QUANTITY_REQUIRED',
      ],
    ])('answers %s with a code, not HTTP_400', async (_name, input, code) => {
      const error = await service
        .adjustStock('item-1', { ...base, ...input })
        .catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code,
      });
    });
  });

  it('rejects OTHER adjustment reason when note is blank after trim', async () => {
    await expect(
      service.adjustStock('item-1', {
        locationId: 'loc-1',
        quantity: 1,
        reason: StockAdjustmentReason.OTHER,
        note: '   ',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('updates catalog fields and audits inside the same transaction', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
    });
    prisma.catalogItem.findMany.mockResolvedValueOnce([]);
    tx.catalogItem.update.mockResolvedValue({
      id: 'item-1',
      sku: 'NEW',
      name: 'New name',
      cost_price: 3,
      retail_price: 4,
      brand_id: null,
      revision: BigInt(7),
      unit: 'pcs',
      revenue_group_id: null,
    });

    await service.updateItem('item-1', {
      sku: 'NEW',
      name: 'New name',
      cost_price: 3,
      retail_price: 4,
    });

    expect(tx.catalogItem.update).toHaveBeenCalled();
    expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
      expect.objectContaining({ source: 'inventory.item_edit' }),
      tx,
    );
  });

  describe('unit lock (AUT-2554)', () => {
    const existing = {
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: null,
      unit: 'pcs',
    };
    const dto = {
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      unit: 'kg',
    };

    beforeEach(() => {
      tx.inventoryStock.findFirst.mockResolvedValue(null);
      prisma.catalogItem.findFirst.mockResolvedValueOnce(existing);
      prisma.catalogItem.findMany.mockResolvedValueOnce([]);
      tx.catalogItem.update.mockResolvedValue({
        ...existing,
        unit: 'kg',
        revision: BigInt(2),
      });
    });

    it.each([
      ['stock on hand', () => tx.inventoryStock.findFirst],
      ['a ledger transaction', () => tx.inventoryTransaction.findFirst],
      ['a transfer line', () => tx.stockTransferLine.findFirst],
      ['an order line', () => tx.purchaseOrderItem.findFirst],
      ['a reservation', () => tx.workshopTaskLineItem.findFirst],
    ])(
      'WHEN the item has %s THEN a unit change is 409 CATALOG_ITEM_UNIT_LOCKED and nothing is written',
      async (_label, pick) => {
        pick().mockResolvedValueOnce({ id: 'x' });

        await expect(service.updateItem('item-1', dto)).rejects.toMatchObject({
          response: { code: 'CATALOG_ITEM_UNIT_LOCKED' },
        });
        expect(tx.catalogItem.update).not.toHaveBeenCalled();
        expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
      },
    );

    it('WHEN the item was never booked THEN the unit changes and the audit holds old and new unit', async () => {
      await service.updateItem('item-1', dto);

      expect(tx.catalogItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ unit: 'kg' }),
        }),
      );
      expect(auditService.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          before: expect.objectContaining({ unit: 'pcs' }),
          after: expect.objectContaining({ unit: 'kg' }),
        }),
        tx,
      );
    });

    it('WHEN the unit stays the same on a booked item THEN the edit passes', async () => {
      tx.inventoryTransaction.findFirst.mockResolvedValueOnce({ id: 'x' });
      tx.catalogItem.update.mockResolvedValue({
        ...existing,
        revision: BigInt(2),
      });

      await service.updateItem('item-1', { ...dto, unit: 'pcs' });

      expect(tx.inventoryTransaction.findFirst).not.toHaveBeenCalled();
      expect(tx.catalogItem.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('revision check (AUT-4435)', () => {
    const dto = { sku: 'OLD', name: 'New', cost_price: 1, retail_price: 2 };
    const noRow = () =>
      new Prisma.PrismaClientKnownRequestError('No record found', {
        code: 'P2025',
        clientVersion: 'test',
      });

    beforeEach(() => {
      prisma.catalogItem.findFirst.mockResolvedValueOnce({
        id: 'item-1',
        ...dto,
      });
      prisma.catalogItem.findMany.mockResolvedValueOnce([]);
      tx.catalogItem.update.mockResolvedValue({
        id: 'item-1',
        ...dto,
        revision: BigInt(8),
        unit: 'pcs',
      });
    });

    it('WHEN a revision is sent THEN the write itself is limited to it', async () => {
      await service.updateItem('item-1', { ...dto, revision: 7 });

      expect(tx.catalogItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item-1', tenant_id: 'tenant-1', revision: BigInt(7) },
        }),
      );
    });

    it('WHEN no revision is sent THEN the write is not limited', async () => {
      await service.updateItem('item-1', dto);

      expect(tx.catalogItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'item-1', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('WHEN the revision is outdated THEN 409 CATALOG_ITEM_CHANGED and no audit entry', async () => {
      tx.catalogItem.update.mockRejectedValueOnce(noRow());

      await expect(
        service.updateItem('item-1', { ...dto, revision: 7 }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CATALOG_ITEM_CHANGED' },
      });
      expect(auditService.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('WHEN the write fails without a revision THEN the error stays as it is', async () => {
      const error = noRow();
      tx.catalogItem.update.mockRejectedValueOnce(error);

      await expect(service.updateItem('item-1', dto)).rejects.toBe(error);
    });
  });

  it('rejects an edit to a SKU that differs only by case from another item (AUT-1461)', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
    });
    prisma.catalogItem.findMany.mockResolvedValueOnce([
      { id: 'item-2', sku: 'OF-1007-MAH' },
    ]);

    await expect(
      service.updateItem('item-1', {
        sku: ' of-1007-mah ',
        name: 'n',
        cost_price: 1,
        retail_price: 2,
      }),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_ITEM_SKU_TAKEN' },
    });
    expect(prisma.catalogItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          sku: { contains: 'OF-1007-MAH', mode: 'insensitive' },
          id: { not: 'item-1' },
        },
      }),
    );
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
  });

  it('maps a unique violation on update to CATALOG_ITEM_SKU_TAKEN', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: ' abc',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
    });
    prisma.catalogItem.findMany.mockResolvedValueOnce([]);
    tx.catalogItem.update.mockRejectedValue({ code: 'P2002' });

    await expect(
      service.updateItem('item-1', {
        sku: 'ABC',
        name: 'n',
        cost_price: 1,
        retail_price: 2,
      }),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_ITEM_SKU_TAKEN' },
    });
  });

  it('rejects an unknown unit on update before touching the database', async () => {
    await expect(
      service.updateItem('item-1', {
        sku: 'NEW',
        name: 'New name',
        cost_price: 3,
        retail_price: 4,
        unit: 'banane',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVENTORY_UNIT_INVALID' },
    });
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
  });
  it('assigns a revenue group of the tenant on update (AUT-2170)', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: null,
    });
    prisma.catalogItem.findMany.mockResolvedValueOnce([]);
    prisma.revenueGroup.findFirst.mockResolvedValueOnce({ id: 7 });
    tx.catalogItem.update.mockResolvedValue({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: 7,
    });

    await service.updateItem('item-1', {
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      revenue_group_id: 7,
    });

    expect(prisma.revenueGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 7, tenant_id: 'tenant-1', is_active: true },
      }),
    );
    expect(tx.catalogItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ revenue_group_id: 7 }),
      }),
    );
  });

  it('rejects a revenue group of another tenant on update (AUT-2170)', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: null,
    });
    prisma.revenueGroup.findFirst.mockResolvedValueOnce(null);

    await expect(
      service.updateItem('item-1', {
        sku: 'OLD',
        name: 'n',
        cost_price: 1,
        retail_price: 2,
        revenue_group_id: 99,
      }),
    ).rejects.toThrow(/Revenue group with ID 99/);
    expect(tx.catalogItem.update).not.toHaveBeenCalled();
  });

  it('keeps the revenue group an article already uses once it is deactivated (AUT-2169)', async () => {
    prisma.catalogItem.findFirst.mockResolvedValueOnce({
      id: 'item-1',
      sku: 'OLD',
      name: 'Old name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: 7,
    });
    prisma.catalogItem.findMany.mockResolvedValueOnce([]);
    prisma.revenueGroup.findFirst.mockResolvedValueOnce({ id: 7 });
    tx.catalogItem.update.mockResolvedValue({
      id: 'item-1',
      sku: 'OLD',
      name: 'New name',
      cost_price: 1,
      retail_price: 2,
      brand_id: null,
      revenue_group_id: 7,
    });

    await service.updateItem('item-1', {
      sku: 'OLD',
      name: 'New name',
      cost_price: 1,
      retail_price: 2,
      revenue_group_id: 7,
    });

    expect(prisma.revenueGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 7, tenant_id: 'tenant-1' } }),
    );
  });

  describe('booking into an inactive or deleted bin (AUT-2555)', () => {
    const inactiveBins = [
      ['deactivated', { is_active: false, deletedAt: null }],
      ['deleted', { is_active: true, deletedAt: new Date() }],
    ] as const;
    const createMany = jest.fn();
    let real: InventoryItemMutationsService;

    beforeEach(async () => {
      const txWithLocations = tx as typeof tx & {
        storageLocation: { findFirst: jest.Mock; findMany?: jest.Mock };
      };
      txWithLocations.storageLocation.findMany = jest.fn();
      const ledger = new LedgerService(
        prisma as never,
        tenantContext as never,
        siteContext as never,
        valuationService as never,
      );
      (tx as Record<string, unknown>).inventoryTransaction = { createMany };
      const module = await Test.createTestingModule({
        providers: [
          InventoryItemMutationsService,
          { provide: PrismaService, useValue: prisma },
          { provide: LedgerService, useValue: ledger },
          { provide: AuditService, useValue: auditService },
          { provide: TenantContextService, useValue: tenantContext },
          { provide: SiteContextService, useValue: siteContext },
          { provide: InventoryValuationService, useValue: valuationService },
          { provide: InventoryService, useValue: inventoryService },
        ],
      }).compile();
      real = module.get(InventoryItemMutationsService);
      prisma.catalogItem.findFirst.mockResolvedValue({
        id: 'item-1',
        unit: 'pcs',
      });
    });

    const mockBin = (state: Record<string, unknown>) =>
      (
        tx.storageLocation as unknown as { findMany: jest.Mock }
      ).findMany.mockResolvedValue([
        {
          id: 'loc-1',
          site_id: 'site-1',
          type: LocationType.bin,
          name: 'Bin 1',
          ...state,
        },
      ]);

    it.each(inactiveBins)(
      'receive: answers 409 LOCATION_INACTIVE for a %s bin and books nothing',
      async (_name, state) => {
        mockBin(state);

        await expect(
          real.receiveStock('item-1', {
            locationId: 'loc-1',
            quantity: 2,
            unitCost: 5,
          }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'LOCATION_INACTIVE' },
        });
        expect(createMany).not.toHaveBeenCalled();
      },
    );

    it.each(inactiveBins)(
      'positive correction: answers 409 LOCATION_INACTIVE for a %s bin and books nothing',
      async (_name, state) => {
        mockBin(state);

        await expect(
          real.adjustStock('item-1', {
            locationId: 'loc-1',
            quantity: 3,
            reason: StockAdjustmentReason.FOUND,
          }),
        ).rejects.toMatchObject({
          status: 409,
          response: { code: 'LOCATION_INACTIVE' },
        });
        expect(createMany).not.toHaveBeenCalled();
      },
    );
  });
});
