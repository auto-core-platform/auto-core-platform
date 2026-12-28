import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsReservationKind,
  PartsReservationStatus,
  PurchaseOrderStatus,
  TransactionType,
  Prisma,
} from '@prisma/client';
import { PurchaseReceiptService } from './purchase-receipt.service.js';
import { hashIdempotencyBody } from '../customer/customer-create-idempotency.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { SalesPickService } from '../sales/sales-order/sales-pick.service.js';
import { SupplierReturnReceiptService } from './supplier-return/supplier-return-receipt.service.js';

import Decimal = Prisma.Decimal;

describe('PurchaseReceiptService', () => {
  let service: PurchaseReceiptService;

  const mockPrismaService = {
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: any) => any) => cb(mockPrismaService)),
    $queryRaw: jest.fn().mockResolvedValue([]),
    workshopOrder: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    purchaseOrder: {
      findFirst: jest.fn(),
      update: jest.fn().mockResolvedValue({ id: 'po-1' }),
      updateMany: jest.fn(),
    },
    purchaseOrderItem: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    partsReservation: {
      updateMany: jest.fn(),
      create: jest.fn(),
    },
    vendorArticle: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      createMany: jest.fn(),
      findFirst: jest.fn(),
    },
    inventoryStock: {
      findFirst: jest.fn(),
    },
    workshopTask: {
      updateMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workshopTaskLineItem: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findMany: jest.fn(),
    },
    notificationOutbox: {
      createMany: jest.fn(),
    },
    storageLocation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      updateMany: jest.fn(),
      create: jest.fn(),
      createMany: jest.fn(),
    },
    $executeRaw: jest.fn(),
    purchaseReceipt: {
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    httpIdempotencyKey: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      findFirst: jest.fn(),
    },
    purchaseReceiptLine: {
      createMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    tenantMember: {
      findFirst: jest.fn(),
    },
  };

  const mockLedgerService = {
    recordTransactions: jest.fn(),
  };

  const mockTenantContextService = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
  };

  const mockPushNotifier = {
    enqueueInTx: jest.fn().mockResolvedValue(['push-1']),
    wakeUp: jest.fn().mockResolvedValue(undefined),
  };

  const mockAtpService = {
    reserveOnHand: jest.fn(),
  };

  const mockReturns = { record: jest.fn() };
  const mockSalesPickService = {
    reserveReceivedInTx: jest.fn(),
    lockForReceipt: jest.fn(),
  };

  const mockSiteContextService = {
    getSiteId: jest.fn().mockResolvedValue('site-1'),
  };

  const warehouse = {
    id: 'wh-1',
    code: 'WH-001',
    site_id: 'site-1',
    type: 'warehouse',
  };
  const generalBin = {
    id: 'bin-1',
    code: 'WH-001-GEN',
    parent_id: 'wh-1',
    type: 'bin',
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchaseReceiptService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: LedgerService, useValue: mockLedgerService },
        { provide: TenantContextService, useValue: mockTenantContextService },
        { provide: SiteContextService, useValue: mockSiteContextService },
        { provide: PushNotifierService, useValue: mockPushNotifier },
        { provide: AtpService, useValue: mockAtpService },
        { provide: SalesPickService, useValue: mockSalesPickService },
        { provide: SupplierReturnReceiptService, useValue: mockReturns },
      ],
    }).compile();

    service = module.get<PurchaseReceiptService>(PurchaseReceiptService);

    jest.clearAllMocks();
    mockPrismaService.$queryRaw.mockReset().mockResolvedValue([]);
    mockPrismaService.$transaction
      .mockReset()
      .mockImplementation((cb: (tx: any) => any) => cb(mockPrismaService));
    mockPrismaService.purchaseOrder.findFirst.mockReset();
    mockPrismaService.purchaseOrder.updateMany.mockReset();
    mockPrismaService.purchaseOrderItem.updateMany.mockReset();
    mockPrismaService.partsReservation.updateMany.mockReset();
    mockPrismaService.partsReservation.create
      .mockReset()
      .mockResolvedValue({ id: 'slice-1' });
    mockPrismaService.inventoryStock.findFirst
      .mockReset()
      .mockResolvedValue({ id: 'stock-1' });
    mockAtpService.reserveOnHand.mockReset().mockResolvedValue(undefined);
    mockPrismaService.workshopTask.updateMany.mockReset();
    mockPrismaService.workshopOrder.findMany.mockReset().mockResolvedValue([]);
    mockPrismaService.workshopOrder.updateMany
      .mockReset()
      .mockResolvedValue({ count: 1 });
    mockPrismaService.storageLocation.findFirst.mockReset();
    mockPrismaService.storageLocation.findMany.mockReset();
    mockPrismaService.storageLocation.create.mockReset();
    mockPrismaService.storageLocation.updateMany
      .mockReset()
      .mockResolvedValue({ count: 1 });
    mockPrismaService.purchaseReceipt.create
      .mockReset()
      .mockResolvedValue({ id: 'receipt-1' });
    mockPrismaService.purchaseReceiptLine.createMany.mockReset();
    mockPrismaService.user.findUnique.mockReset();
    mockPrismaService.tenantMember.findFirst.mockReset();
    mockTenantContextService.getAuthenticatedUser.mockReturnValue(undefined);
    mockLedgerService.recordTransactions.mockReset();
    mockLedgerService.recordTransactions.mockResolvedValue([]);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  function buildReservation(
    overrides: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return {
      id: 'res-1',
      status: PartsReservationStatus.ORDERED,
      detached_at: null,
      quantity: new Decimal(4),
      quantity_received: new Decimal(0),
      workshop_task_line_item: {
        id: 'line-1',
        workshop_task_id: 'task-1',
        workshop_task: {
          id: 'task-1',
          workshop_order: {
            id: 'order-1',
            site_id: 'site-1',
            staging_location_id: 'tote-1',
          },
        },
      },
      ...overrides,
    };
  }

  function buildPoItem(
    reservation: Record<string, unknown> | null,
  ): Record<string, unknown> {
    return {
      id: 'poi-1',
      catalog_item_id: 'cat-1',
      quantity: new Decimal(4),
      quantity_received: new Decimal(0),
      quantity_invoiced: new Decimal(0),
      unit_cost: new Decimal(10),
      parts_reservation: reservation,
    };
  }

  function mockReceiptOrder(
    items: Record<string, unknown>[],
    status: PurchaseOrderStatus = PurchaseOrderStatus.SENT,
  ): void {
    const relationOrder = {
      id: 'order-1',
      order_number: 'PO-2026-0001',
      status,
      items,
    };
    const finalOrder = {
      id: 'order-1',
      order_number: 'PO-2026-0001',
      status: PurchaseOrderStatus.COMPLETED,
      items: items.map((item) => ({
        ...item,
        quantity_received: item.quantity as Decimal,
      })),
    };

    mockPrismaService.purchaseOrder.findFirst.mockImplementation(
      async (args: { include?: unknown }) => {
        const include = args?.include as
          { items?: { include?: unknown } } | undefined;
        // The relation load nests `include`; the final status fetch only orders the items.
        if (include?.items?.include) {
          return relationOrder;
        }
        return finalOrder;
      },
    );
  }

  const lineWithStaged = (staged: number[]) => [
    {
      id: 'line-1',
      quantity: new Decimal(4),
      parts_reservations: staged.map((quantity_staged) => ({
        quantity_staged: new Decimal(quantity_staged),
        quantity_consumed: new Decimal(0),
      })),
    },
  ];

  describe('resolveWarehouseAndGeneralBin', () => {
    const siteScope = {
      tenant_id: 'tenant-1',
      site_id: 'site-b',
      type: 'warehouse',
      deletedAt: null,
    };

    it('returns the only warehouse of the site and its general bin', async () => {
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        warehouse,
      ]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce(
        generalBin,
      );

      const result = await service.resolveWarehouseAndGeneralBin(
        mockPrismaService as any,
        'tenant-1',
        'site-b',
      );

      expect(result).toEqual({ warehouse, generalBin });
      expect(mockPrismaService.storageLocation.findMany).toHaveBeenCalledWith({
        where: siteScope,
        orderBy: [{ code: 'asc' }, { id: 'asc' }],
        take: 2,
      });
      expect(mockPrismaService.storageLocation.create).not.toHaveBeenCalled();
    });

    it('creates warehouse and general bin if the site has none', async () => {
      const createdWarehouse = { ...warehouse, id: 'wh-created' };
      const createdBin = {
        ...generalBin,
        id: 'bin-created',
        parent_id: 'wh-created',
      };
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([]);
      mockPrismaService.storageLocation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(createdBin);
      mockPrismaService.storageLocation.create.mockResolvedValueOnce(
        createdWarehouse,
      );

      const result = await service.resolveWarehouseAndGeneralBin(
        mockPrismaService as any,
        'tenant-1',
        'site-b',
      );

      expect(result).toEqual({
        warehouse: createdWarehouse,
        generalBin: createdBin,
      });
      expect(mockPrismaService.storageLocation.create).toHaveBeenCalledTimes(1);
      expect(mockPrismaService.storageLocation.createMany).toHaveBeenCalledWith(
        expect.objectContaining({ skipDuplicates: true }),
      );
      expect(
        mockPrismaService.storageLocation.create.mock.calls[0][0].data.site_id,
      ).toBe('site-b');
    });

    it('reuses the bin with code <warehouse>-GEN even when it was renamed', async () => {
      const renamed = { ...generalBin, name: 'Allgemeines Fach' };
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        warehouse,
      ]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce(
        renamed,
      );

      const result = await service.resolveWarehouseAndGeneralBin(
        mockPrismaService as any,
        'tenant-1',
        'site-b',
      );

      expect(result.generalBin).toBe(renamed);
      expect(mockPrismaService.storageLocation.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          site_id: warehouse.site_id,
          code: `${warehouse.code}-GEN`,
        },
      });
      expect(
        mockPrismaService.storageLocation.createMany,
      ).not.toHaveBeenCalled();
    });

    it('answers RECEIPT_GENERAL_BIN_CONFLICT when the code belongs to another location', async () => {
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        warehouse,
      ]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce({
        ...generalBin,
        parent_id: 'other-parent',
      });

      await expect(
        service.resolveWarehouseAndGeneralBin(
          mockPrismaService as any,
          'tenant-1',
          'site-b',
        ),
      ).rejects.toMatchObject({
        response: { code: 'RECEIPT_GENERAL_BIN_CONFLICT' },
        status: 409,
      });
      expect(
        mockPrismaService.storageLocation.createMany,
      ).not.toHaveBeenCalled();
    });

    it('uses the winner when a concurrent receipt created the bin first (duplicate skipped)', async () => {
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        warehouse,
      ]);
      mockPrismaService.storageLocation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(generalBin);
      mockPrismaService.storageLocation.createMany.mockResolvedValueOnce({
        count: 0,
      });

      const result = await service.resolveWarehouseAndGeneralBin(
        mockPrismaService as any,
        'tenant-1',
        'site-b',
      );

      expect(result.generalBin).toBe(generalBin);
    });

    it('answers RECEIPT_GENERAL_BIN_CONFLICT when the skipped duplicate is a foreign location', async () => {
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        warehouse,
      ]);
      mockPrismaService.storageLocation.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ ...generalBin, type: 'zone' });
      mockPrismaService.storageLocation.createMany.mockResolvedValueOnce({
        count: 0,
      });

      await expect(
        service.resolveWarehouseAndGeneralBin(
          mockPrismaService as any,
          'tenant-1',
          'site-b',
        ),
      ).rejects.toMatchObject({
        response: { code: 'RECEIPT_GENERAL_BIN_CONFLICT' },
        status: 409,
      });
    });

    it('rejects two warehouses at one site without a choice and never guesses', async () => {
      mockPrismaService.storageLocation.findMany.mockResolvedValueOnce([
        { ...warehouse, id: 'wh-parts', code: 'WH-VIE-01' },
        { ...warehouse, id: 'wh-tire', code: 'WH-TIRE-01' },
      ]);

      await expect(
        service.resolveWarehouseAndGeneralBin(
          mockPrismaService as any,
          'tenant-1',
          'site-b',
        ),
      ).rejects.toMatchObject({
        response: { code: 'RECEIPT_WAREHOUSE_REQUIRED' },
        status: 422,
      });
      expect(mockPrismaService.storageLocation.create).not.toHaveBeenCalled();
    });

    it('uses the chosen warehouse of a two-warehouse site, scoped by tenant and site', async () => {
      const parts = { ...warehouse, id: 'wh-parts', code: 'WH-VIE-01' };
      mockPrismaService.storageLocation.findFirst
        .mockResolvedValueOnce(parts)
        .mockResolvedValueOnce({ ...generalBin, parent_id: 'wh-parts' });

      const result = await service.resolveWarehouseAndGeneralBin(
        mockPrismaService as any,
        'tenant-1',
        'site-b',
        'wh-parts',
      );

      expect(result.warehouse).toBe(parts);
      expect(mockPrismaService.storageLocation.findMany).not.toHaveBeenCalled();
      expect(
        mockPrismaService.storageLocation.findFirst,
      ).toHaveBeenNthCalledWith(1, {
        where: { ...siteScope, id: 'wh-parts' },
      });
    });

    it('throws when the given warehouse root is not in the site', async () => {
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.resolveWarehouseAndGeneralBin(
          mockPrismaService as any,
          'tenant-1',
          'site-b',
          'wh-x',
        ),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrismaService.storageLocation.create).not.toHaveBeenCalled();
    });
  });

  describe('AUT-3289: repeated receipt with the same Idempotency-Key', () => {
    const items = [{ itemId: 'poi-1', quantity: 4 }];
    const booked = { id: 'order-1', items: [] };
    const receive = (quantity = 4) =>
      service.receiveItems(
        'order-1',
        [{ itemId: 'poi-1', quantity }],
        undefined,
        {},
        'dialog-key-1',
      );

    /** A store with one row: the hash the first request wrote. */
    async function bookedKey() {
      mockPrismaService.httpIdempotencyKey.createMany.mockResolvedValue({
        count: 0,
      });
      mockPrismaService.httpIdempotencyKey.findFirst.mockResolvedValue({
        request_hash: hashIdempotencyBody({
          orderId: 'order-1',
          content: { items, warehouseRootId: undefined, document: {} },
        }),
      });
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(booked);
    }

    it('WHEN the key has already booked THEN the order is returned and nothing is posted or notified', async () => {
      await bookedKey();

      await expect(receive()).resolves.toBe(booked);
      expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).not.toHaveBeenCalled();
      expect(mockPushNotifier.wakeUp).toHaveBeenCalledWith('tenant-1', []);
    });

    it('WHEN the same key comes with other quantities THEN it is refused with IDEMPOTENCY_KEY_REUSED', async () => {
      await bookedKey();

      await expect(receive(2)).rejects.toMatchObject({
        response: { code: 'IDEMPOTENCY_KEY_REUSED' },
      });
      expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('WHEN the key is not printable THEN it is refused with IDEMPOTENCY_KEY_INVALID', async () => {
      await expect(
        service.receiveItems('order-1', items, undefined, {}, '   '),
      ).rejects.toMatchObject({
        response: { code: 'IDEMPOTENCY_KEY_INVALID' },
      });
      expect(
        mockPrismaService.httpIdempotencyKey.createMany,
      ).not.toHaveBeenCalled();
    });
  });

  describe('receiveItems', () => {
    beforeEach(() => {
      mockPrismaService.storageLocation.findMany.mockResolvedValue([warehouse]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce(
        generalBin,
      );
      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.partsReservation.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.workshopTask.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.workshopTaskLineItem.findMany
        .mockReset()
        .mockResolvedValue(lineWithStaged([4]));
    });

    it('throws NotFoundException if purchase order not found (also for an order of another tenant)', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(null);

      await expect(
        service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 5 }]),
      ).rejects.toThrow(NotFoundException);
      // Tenant isolation: the lookup is scoped to the caller's tenant, so a foreign order is "not found".
      expect(mockPrismaService.purchaseOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'order-1',
            tenant_id: 'tenant-1',
          }),
        }),
      );
    });

    it('throws 409 PURCHASE_ORDER_NOT_RECEIVABLE if PO status is not receivable', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'order-1',
        status: PurchaseOrderStatus.CANCELLED,
        items: [],
      });

      await expect(
        service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 5 }]),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'PURCHASE_ORDER_NOT_RECEIVABLE' },
      });
    });

    it('AUT-2574: still books a receipt on an open order of an inactive vendor', async () => {
      mockReceiptOrder([buildPoItem(null)]);
      const base =
        mockPrismaService.purchaseOrder.findFirst.getMockImplementation();
      mockPrismaService.purchaseOrder.findFirst.mockImplementation(
        async (args: unknown) => {
          const order = await base?.(args);
          return order ? { ...order, vendor: { is_active: false } } : order;
        },
      );

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      expect(mockPrismaService.purchaseReceipt.create).toHaveBeenCalledTimes(1);
    });

    it('stores the receipt document with delivery note, date, note and user', async () => {
      mockReceiptOrder([buildPoItem(null)]);
      mockTenantContextService.getAuthenticatedUser.mockReturnValue({
        userId: 'firebase-1',
      });
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'user-1' });
      mockPrismaService.tenantMember.findFirst.mockResolvedValue({ id: 'm-1' });
      mockLedgerService.recordTransactions.mockResolvedValue(['ledger-0']);

      await service.receiveItems(
        'order-1',
        [{ itemId: 'poi-1', quantity: 4 }],
        undefined,
        {
          deliveryNoteNumber: ' LS-4711 ',
          receivedOn: '2026-12-01',
          note: 'Karton beschädigt',
        },
      );

      expect(mockPrismaService.purchaseReceipt.create).toHaveBeenCalledWith({
        data: {
          tenant_id: 'tenant-1',
          purchase_order_id: 'order-1',
          delivery_note_number: 'LS-4711',
          received_on: new Date('2026-12-01T00:00:00.000Z'),
          note: 'Karton beschädigt',
          received_by_user_id: 'user-1',
        },
        select: { id: true },
      });
      expect(
        mockPrismaService.purchaseReceiptLine.createMany,
      ).toHaveBeenCalledWith({
        data: [
          {
            tenant_id: 'tenant-1',
            receipt_id: 'receipt-1',
            purchase_order_item_id: 'poi-1',
            quantity: new Decimal(4),
            ledger_transaction_id: 'ledger-0',
          },
        ],
      });
    });

    it('stores a receipt without delivery note and defaults the date to today', async () => {
      mockReceiptOrder([buildPoItem(null)]);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      const data =
        mockPrismaService.purchaseReceipt.create.mock.calls[0][0].data;
      expect(data.delivery_note_number).toBeNull();
      expect(data.note).toBeNull();
      expect(data.received_by_user_id).toBeNull();
      expect(data.received_on.toISOString().slice(0, 10)).toBe(
        siteDay(new Date()),
      );
    });

    it('does not create a receipt document when the scanner joins the transaction', async () => {
      mockReceiptOrder([buildPoItem(null)]);

      await service.receiveItemsInTransaction(
        mockPrismaService as any,
        'order-1',
        [{ itemId: 'poi-1', quantity: 4 }],
      );

      expect(mockPrismaService.purchaseReceipt.create).not.toHaveBeenCalled();
    });

    it('receives an unlinked item into the default general bin', async () => {
      const items = [buildPoItem(null)];
      mockReceiptOrder(items);

      const result = await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 4 },
      ]);

      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: 'poi-1',
          tenant_id: 'tenant-1',
          quantity_received: new Decimal(0),
        },
        data: { quantity_received: { increment: new Decimal(4) } },
      });

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          {
            itemId: 'cat-1',
            locationId: 'bin-1',
            quantity: new Decimal(4),
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: 'PO-2026-0001',
            costBasis: new Decimal(10),
          },
        ],
        mockPrismaService,
      );
      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
      expect(mockPrismaService.workshopTask.updateMany).not.toHaveBeenCalled();
      expect(result.status).toBe(PurchaseOrderStatus.COMPLETED);
    });

    const jobItem = (id: string) =>
      buildPoItem(
        buildReservation({
          workshop_task_line_item: {
            id: `line-${id}`,
            workshop_task_id: `task-${id}`,
            workshop_task: {
              id: `task-${id}`,
              workshop_order: {
                id: `job-${id}`,
                site_id: 'site-1',
                staging_location_id: `tote-${id}`,
              },
            },
          },
        }),
      );

    it.each([
      {
        receipt: 'a single receipt',
        jobs: ['a'],
        book: () =>
          service.receiveItemsInTransaction(
            mockPrismaService as never,
            'order-1',
            [{ itemId: 'poi-1', quantity: 1 }],
          ),
      },
      {
        receipt: 'a delivery over two orders',
        jobs: ['a', 'b'],
        book: () =>
          service.lockReceiptsInTransaction(
            mockPrismaService as never,
            ['order-1', 'order-2'].map((orderId) => ({
              orderId,
              items: [{ itemId: 'poi-1', quantity: 1 }],
            })),
          ),
      },
    ])(
      'claims the totes of every job of $receipt before it locks stock, as a workshop pick does (AUT-3363)',
      async ({ jobs, book }) => {
        // Each load of a purchase order (before and under its locks) serves the next job's line.
        const [first, second = first] = jobs.map(jobItem);
        mockReceiptOrder([first]);
        const load =
          mockPrismaService.purchaseOrder.findFirst.getMockImplementation();
        mockPrismaService.purchaseOrder.findFirst.mockImplementation(
          async (args: { where?: { id?: string }; include?: unknown }) => {
            const order = await load?.(args);
            return args.where?.id === 'order-2'
              ? { ...order, items: [second] }
              : order;
          },
        );
        const { lockForReceipt } = mockSalesPickService;
        // Claiming the tote a job already holds locks its workshop order row (`claimOrderTote`).
        const { updateMany } = mockPrismaService.workshopOrder;
        lockForReceipt.mockClear();
        updateMany.mockClear();

        await book();

        const claimed = updateMany.mock.calls.map(
          ([args]) => (args as { where: { id: string } }).where.id,
        );
        expect(claimed.slice(0, jobs.length)).toEqual(
          jobs.map((id) => `job-${id}`),
        );
        expect(lockForReceipt).toHaveBeenCalledTimes(1);
        expect(
          updateMany.mock.invocationCallOrder[jobs.length - 1],
        ).toBeLessThan(lockForReceipt.mock.invocationCallOrder[0]);
      },
    );

    it('locks all orders of a delivery, then the articles of all their lines in one step (AUT-3363)', async () => {
      mockReceiptOrder([buildPoItem(buildReservation({}))]);
      const { lockForReceipt } = mockSalesPickService;
      lockForReceipt.mockClear();

      await service.lockReceiptsInTransaction(mockPrismaService as never, [
        { orderId: 'order-1', items: [{ itemId: 'poi-1', quantity: 1 }] },
        { orderId: 'order-2', items: [{ itemId: 'poi-1', quantity: 1 }] },
      ]);

      expect(lockForReceipt).toHaveBeenCalledTimes(1);
      expect(lockForReceipt.mock.calls[0]?.[2]).toHaveLength(2);
      expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it('receiveItemsInTransaction joins the caller transaction and returns the ledger row per PO item', async () => {
      mockReceiptOrder([buildPoItem(null)]);
      mockLedgerService.recordTransactions.mockResolvedValue(['ledger-1']);
      mockPrismaService.$transaction.mockClear();

      const result = await service.receiveItemsInTransaction(
        mockPrismaService as unknown as Prisma.TransactionClient,
        'order-1',
        [{ itemId: 'poi-1', quantity: 4 }],
      );

      expect(mockPrismaService.$transaction).not.toHaveBeenCalled();
      expect(result.rows).toEqual([
        {
          poItemId: 'poi-1',
          locationId: 'bin-1',
          ledgerRowId: 'ledger-1',
          quantity: new Decimal(4),
        },
      ]);
      expect(result.order.status).toBe(PurchaseOrderStatus.COMPLETED);
    });

    it('receives an allocated item into the job tote and stages the reservation', async () => {
      const items = [buildPoItem(buildReservation())];
      mockReceiptOrder(items);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          {
            itemId: 'cat-1',
            locationId: 'tote-1',
            quantity: new Decimal(4),
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: 'PO-2026-0001',
            costBasis: new Decimal(10),
            partsReservationId: 'res-1',
          },
        ],
        mockPrismaService,
      );

      expect(
        mockPrismaService.partsReservation.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          id: 'res-1',
          status: {
            in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
          },
          detached_at: null,
          quantity_received: new Decimal(0),
        },
        data: {
          quantity_received: { increment: new Decimal(4) },
          quantity_staged: { increment: new Decimal(4) },
          status: PartsReservationStatus.STAGED,
          location_id: 'tote-1',
          tote_cost_basis: new Decimal(10),
        },
      });

      expect(mockPrismaService.workshopTask.updateMany).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', id: { in: ['task-1'] } },
        data: { line_items_version: { increment: 1 } },
      });
    });

    it('AUT-3293: books only the job quantity into the tote and the surplus as free stock', async () => {
      mockReceiptOrder([
        { ...buildPoItem(buildReservation()), quantity: new Decimal(10) },
      ]);

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 10 },
      ]);

      const [entries] = mockLedgerService.recordTransactions.mock.calls[0] as [
        Array<{
          locationId: string;
          quantity: Decimal;
          partsReservationId?: string;
        }>,
      ];
      expect(
        entries.map((entry) => [
          entry.locationId,
          entry.quantity.toString(),
          entry.partsReservationId,
        ]),
      ).toEqual([
        ['tote-1', '4', 'res-1'],
        ['bin-1', '6', undefined],
      ]);
    });

    it('AUT-2760: a fully received tote line becomes STAGED in the tenant scope and the mechanic gets the parts-ready notice', async () => {
      mockReceiptOrder([buildPoItem(buildReservation())]);
      mockPrismaService.workshopTaskLineItem.findMany.mockResolvedValue(
        lineWithStaged([4]),
      );
      mockPrismaService.workshopTask.findMany.mockResolvedValueOnce([
        {
          id: 'task-1',
          mechanic_id: 'mech-1',
          line_items_version: 7,
          workshop_order: {
            id: 'order-1',
            mechanic_id: null,
            stagingLocation: { code: 'TOTE-1' },
          },
          line_items: [{ part_execution_status: 'STAGED' }],
        },
      ]);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      expect(
        mockPrismaService.workshopTaskLineItem.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          id: { in: ['line-1'] },
          type: 'PART',
          part_execution_status: 'PENDING_PICK',
        },
        data: { part_execution_status: 'STAGED' },
      });
      expect(
        mockPrismaService.notificationOutbox.createMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              tenant_id: 'tenant-1',
              event_type: 'WORKSHOP_PARTS_READY',
              source_entity_id: 'task-1',
            }),
          ],
        }),
      );
      expect(mockPushNotifier.enqueueInTx).toHaveBeenCalledWith(
        mockPrismaService,
        expect.objectContaining({
          tenantId: 'tenant-1',
          eventType: 'WORKSHOP_PARTS_READY',
          extraEmployeeIds: ['mech-1'],
        }),
        expect.any(Date),
      );
      expect(mockPushNotifier.wakeUp).toHaveBeenCalledWith('tenant-1', [
        'push-1',
      ]);
    });

    it('AUT-2760: a split line stays open when the receipt fills only the PO slice', async () => {
      mockReceiptOrder([
        buildPoItem(buildReservation({ quantity: new Decimal(2) })),
      ]);
      // 2 of 4 are staged (the PO slice); the stock slice is not picked yet.
      mockPrismaService.workshopTaskLineItem.findMany.mockResolvedValue(
        lineWithStaged([0, 2]),
      );

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      expect(
        mockPrismaService.workshopTaskLineItem.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('AUT-2760: a partial delivery leaves the line status untouched', async () => {
      mockReceiptOrder([
        buildPoItem(buildReservation({ quantity: new Decimal(4) })),
      ]);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 2 }]);

      expect(
        mockPrismaService.workshopTaskLineItem.updateMany,
      ).not.toHaveBeenCalled();
    });

    describe('order without a tote (AUT-2759)', () => {
      const noToteReservation = () =>
        buildReservation({
          workshop_task_line_item: {
            id: 'line-1',
            workshop_task_id: 'task-1',
            workshop_task: {
              id: 'task-1',
              workshop_order: {
                id: 'order-1',
                site_id: 'site-1',
                staging_location_id: null,
              },
            },
          },
        });

      it('assigns the next free tote of the site to the order and stages into it', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([
            { id: 'tote-2', code: 'VIE-TOTE-02', name: 'Kiste 2' },
            { id: 'tote-3', code: 'VIE-TOTE-03', name: 'Kiste 3' },
          ]);
        mockPrismaService.workshopOrder.findMany.mockResolvedValueOnce([
          { staging_location_id: 'tote-2', order_number: 'WO-0002' },
        ]);
        mockPrismaService.workshopOrder.updateMany.mockResolvedValue({
          count: 1,
        });

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 4 },
        ]);

        expect(mockPrismaService.workshopOrder.updateMany).toHaveBeenCalledWith(
          {
            where: {
              id: 'order-1',
              tenant_id: 'tenant-1',
              site_id: 'site-1',
              staging_location_id: null,
            },
            data: { staging_location_id: 'tote-3' },
          },
        );
        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              locationId: 'tote-3',
              partsReservationId: 'res-1',
            }),
          ],
          mockPrismaService,
        );
        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              location_id: 'tote-3',
              status: PartsReservationStatus.STAGED,
            }),
          }),
        );
      });

      it('AUT-3292: holds only the ordered units for the job when a surplus arrives and no tote is free', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([
            { id: 'tote-2', code: 'VIE-TOTE-02', name: 'Kiste 2' },
          ]);
        mockPrismaService.workshopOrder.findMany.mockResolvedValue([
          { staging_location_id: 'tote-2', order_number: 'WO-0002' },
        ]);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 5, overDelivery: 'ACCEPT' },
        ]);

        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              locationId: 'bin-1',
              quantity: new Decimal(4),
              partsReservationId: 'slice-1',
            }),
            expect.objectContaining({
              locationId: 'bin-1',
              quantity: new Decimal(1),
            }),
          ],
          mockPrismaService,
        );
        expect(mockAtpService.reserveOnHand).toHaveBeenCalledTimes(1);
        expect(mockAtpService.reserveOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-1', quantity: new Decimal(4) },
          mockPrismaService,
        );
      });

      it('receives into the general bin as a reserved ON_HAND slice of the order when no tote is free', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([
            { id: 'tote-2', code: 'VIE-TOTE-02', name: 'Kiste 2' },
          ]);
        mockPrismaService.workshopOrder.findMany.mockResolvedValue([
          { staging_location_id: 'tote-2', order_number: 'WO-0002' },
        ]);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 4 },
        ]);

        expect(
          mockPrismaService.workshopOrder.updateMany,
        ).not.toHaveBeenCalled();
        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [
            {
              itemId: 'cat-1',
              locationId: 'bin-1',
              quantity: new Decimal(4),
              type: TransactionType.PURCHASE_RECEIPT,
              referenceId: 'PO-2026-0001',
              costBasis: new Decimal(10),
              partsReservationId: 'slice-1',
            },
          ],
          mockPrismaService,
        );
        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({
              status: PartsReservationStatus.CANCELLED,
              quantity: new Decimal(0),
            }),
          }),
        );
        expect(mockPrismaService.partsReservation.create).toHaveBeenCalledWith({
          data: {
            tenant_id: 'tenant-1',
            workshop_task_line_item_id: 'line-1',
            quantity: new Decimal(4),
            kind: PartsReservationKind.ON_HAND,
            status: PartsReservationStatus.OPEN,
            location_id: 'bin-1',
          },
          select: { id: true },
        });
        // The stock is reserved, so it is no free ATP for other jobs or sales.
        expect(mockAtpService.reserveOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-1', quantity: new Decimal(4) },
          mockPrismaService,
        );
      });

      it('shrinks the order reservation by a partial no-tote receipt and keeps the rest ORDERED', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([]);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 1 },
        ]);

        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              quantity: new Decimal(3),
              status: PartsReservationStatus.ORDERED,
            },
          }),
        );
        expect(mockAtpService.reserveOnHand).toHaveBeenCalledWith(
          { stockId: 'stock-1', quantity: new Decimal(1) },
          mockPrismaService,
        );
      });

      it('skips a tote that a parallel receipt took while it was locked', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([
            { id: 'tote-1', code: 'VIE-TOTE-01', name: 'Kiste 1' },
          ]);
        mockPrismaService.workshopOrder.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([{ id: 'order-9' }]);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 4 },
        ]);

        expect(
          mockPrismaService.workshopOrder.updateMany,
        ).not.toHaveBeenCalled();
        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [expect.objectContaining({ locationId: 'bin-1' })],
          mockPrismaService,
        );
      });

      it('keeps the reservation without tote when a parallel receipt took the order tote', async () => {
        mockReceiptOrder([buildPoItem(noToteReservation())]);
        mockPrismaService.storageLocation.findMany
          .mockReset()
          .mockResolvedValueOnce([warehouse])
          .mockResolvedValueOnce([
            { id: 'tote-1', code: 'VIE-TOTE-01', name: 'Kiste 1' },
          ]);
        mockPrismaService.workshopOrder.updateMany.mockResolvedValue({
          count: 0,
        });

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 4 },
        ]);

        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [expect.objectContaining({ locationId: 'bin-1' })],
          mockPrismaService,
        );
      });
    });

    it.each([
      ['the status stays', PurchaseOrderStatus.COMPLETED, 'update'],
      ['the status changes', PurchaseOrderStatus.SENT, 'updateMany'],
    ] as const)(
      'writes the order header once when %s, so updatedAt rises and one event goes out (AUT-2508, AUT-3363)',
      async (_case, status, write) => {
        const { update, updateMany } = mockPrismaService.purchaseOrder;
        update.mockClear();
        updateMany.mockClear();
        mockReceiptOrder([buildPoItem(buildReservation({}))], status);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 1 },
        ]);

        expect(update.mock.calls.length + updateMany.mock.calls.length).toBe(1);
        expect(mockPrismaService.purchaseOrder[write]).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ updatedAt: expect.any(Date) }),
          }),
        );
      },
    );

    it('keeps a partially received slice ORDERED and does not refreeze cost basis', async () => {
      const items = [
        buildPoItem(
          buildReservation({
            quantity: new Decimal(4),
            quantity_received: new Decimal(2),
          }),
        ),
      ];
      mockReceiptOrder(items);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 1 }]);

      expect(
        mockPrismaService.partsReservation.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          id: 'res-1',
          status: {
            in: [PartsReservationStatus.OPEN, PartsReservationStatus.ORDERED],
          },
          detached_at: null,
          quantity_received: new Decimal(2),
        },
        data: {
          quantity_received: { increment: new Decimal(1) },
          quantity_staged: { increment: new Decimal(1) },
          status: PartsReservationStatus.ORDERED,
          location_id: 'tote-1',
        },
      });
    });

    const released = () =>
      buildReservation({
        status: PartsReservationStatus.CANCELLED,
        detached_at: new Date(),
      });

    it('rejects a locationId outside the site with PURCHASE_RECEIPT_LOCATION_UNAVAILABLE', async () => {
      mockReceiptOrder([buildPoItem(released())]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValue(null);

      await expect(
        service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: 4, locationId: 'bin-elsewhere' },
        ]),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_RECEIPT_LOCATION_UNAVAILABLE' },
      });
      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('AUT-3284: receives a released reservation without locationId into the general bin', async () => {
      mockReceiptOrder([buildPoItem(released())]);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]);

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          {
            itemId: 'cat-1',
            locationId: 'bin-1',
            quantity: new Decimal(4),
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: 'PO-2026-0001',
            costBasis: new Decimal(10),
          },
        ],
        mockPrismaService,
      );
      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('AUT-3284: books a reserved and a released line in one receipt', async () => {
      mockReceiptOrder([
        buildPoItem(buildReservation({})),
        { ...buildPoItem(released()), id: 'poi-2', catalog_item_id: 'cat-2' },
      ]);

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 4 },
        { itemId: 'poi-2', quantity: 4 },
      ]);

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            itemId: 'cat-1',
            locationId: 'tote-1',
            partsReservationId: 'res-1',
          }),
          expect.objectContaining({ itemId: 'cat-2', locationId: 'bin-1' }),
        ]),
        mockPrismaService,
      );
    });

    it('receives a released reservation into the provided free-stock bin', async () => {
      const items = [
        buildPoItem(
          buildReservation({
            status: PartsReservationStatus.CANCELLED,
            detached_at: new Date(),
          }),
        ),
      ];
      mockReceiptOrder(items);
      mockPrismaService.storageLocation.findFirst.mockResolvedValueOnce({
        id: 'bin-9',
      });

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 4, locationId: 'bin-9' },
      ]);

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            itemId: 'cat-1',
            locationId: 'bin-9',
            quantity: new Decimal(4),
            type: TransactionType.PURCHASE_RECEIPT,
          }),
        ],
        mockPrismaService,
      );
      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('ACCEPT books the full over-delivery and raises the ordered quantity', async () => {
      mockReceiptOrder([buildPoItem(null)]);

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 6, overDelivery: 'ACCEPT' },
      ]);

      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: 'poi-1',
          tenant_id: 'tenant-1',
          quantity_received: new Decimal(0),
        },
        data: {
          quantity_received: { increment: new Decimal(6) },
          quantity: { increment: new Decimal(2) },
          quantity_over_accepted: { increment: new Decimal(2) },
        },
      });
      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [expect.objectContaining({ quantity: new Decimal(6) })],
        mockPrismaService,
      );
    });

    it('REJECT books only the open rest and notes the excess as returned', async () => {
      mockReceiptOrder([buildPoItem(null)]);

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 6, overDelivery: 'REJECT' },
      ]);

      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            quantity_received: { increment: new Decimal(4) },
            quantity_rejected: { increment: new Decimal(2) },
          },
        }),
      );
      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [expect.objectContaining({ quantity: new Decimal(4) })],
        mockPrismaService,
      );
    });

    it('rejects an over-delivery without a decision with the public error code', async () => {
      mockReceiptOrder([buildPoItem(null)]);

      await expect(
        service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 6 }]),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_RECEIPT_EXCEEDS_REMAINING' },
      });
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('AUT-3292: 5 of 4 for a job put 4 in the tote and 1 into free stock', async () => {
      mockReceiptOrder([buildPoItem(buildReservation())]);
      mockLedgerService.recordTransactions.mockResolvedValueOnce([
        'row-tote',
        'row-free',
      ]);

      await service.receiveItems(
        'order-1',
        [{ itemId: 'poi-1', quantity: 5, overDelivery: 'ACCEPT' }],
        undefined,
        { deliveryNoteNumber: 'LS-1', confirmDuplicateDeliveryNote: true },
      );

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            locationId: 'tote-1',
            quantity: new Decimal(4),
            partsReservationId: 'res-1',
          }),
          {
            itemId: 'cat-1',
            locationId: 'bin-1',
            quantity: new Decimal(1),
            type: TransactionType.PURCHASE_RECEIPT,
            referenceId: 'PO-2026-0001',
            costBasis: new Decimal(10),
          },
        ],
        mockPrismaService,
      );
      expect(
        mockPrismaService.purchaseReceiptLine.createMany,
      ).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            quantity: new Decimal(4),
            ledger_transaction_id: 'row-tote',
            quantity_over_accepted: undefined,
          }),
          expect.objectContaining({
            quantity: new Decimal(1),
            ledger_transaction_id: 'row-free',
            quantity_over_accepted: new Decimal(1),
          }),
        ],
      });
    });

    it('AUT-3292: a job line stays ORDERED when only surplus stock and part of the reservation arrived', async () => {
      // 4 ordered for the job plus 2 surplus; the job's receipt was reversed, so only the surplus is received.
      mockReceiptOrder([
        {
          ...buildPoItem(buildReservation()),
          quantity: new Decimal(6),
          quantity_received: new Decimal(2),
        },
      ]);

      await service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 2 }]);

      expect(
        mockPrismaService.partsReservation.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: PartsReservationStatus.ORDERED,
          }),
        }),
      );
    });

    it('AUT-3292: ACCEPT books a surplus on a full line of a completed order as free stock', async () => {
      mockReceiptOrder(
        [
          {
            ...buildPoItem(
              buildReservation({
                status: PartsReservationStatus.STAGED,
                quantity_received: new Decimal(4),
              }),
            ),
            quantity_received: new Decimal(4),
          },
        ],
        PurchaseOrderStatus.COMPLETED,
      );

      await service.receiveItems('order-1', [
        { itemId: 'poi-1', quantity: 2, overDelivery: 'ACCEPT' },
      ]);

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [expect.objectContaining({ quantity: new Decimal(2) })],
        mockPrismaService,
      );
      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the purchase order item was updated concurrently', async () => {
      const items = [buildPoItem(null)];
      mockReceiptOrder(items);
      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValueOnce({
        count: 0,
      });

      await expect(
        service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 4 }]),
      ).rejects.toThrow(ConflictException);
    });

    it('AUT-2553: rejects a fractional receipt of a piece item without booking stock', async () => {
      mockReceiptOrder([
        { ...buildPoItem(null), catalog_item: { sku: 'FLT', unit: 'pcs' } },
      ]);

      await expect(
        service.receiveItems('order-1', [{ itemId: 'poi-1', quantity: 3.5 }]),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
      expect(mockLedgerService.recordTransactions).not.toHaveBeenCalled();
    });

    it.each([
      ['1.5', new Decimal('1.5')],
      ['0.001', new Decimal('0.001')],
    ])(
      'preserves decimal quantity %s through the ledger pipeline without truncation',
      async (rawQty, expectedDecimal) => {
        const items = [
          { ...buildPoItem(null), catalog_item: { sku: 'OIL', unit: 'l' } },
        ];
        mockReceiptOrder(items);

        await service.receiveItems('order-1', [
          { itemId: 'poi-1', quantity: parseFloat(rawQty) },
        ]);

        expect(
          mockPrismaService.purchaseOrderItem.updateMany,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            data: { quantity_received: { increment: expectedDecimal } },
          }),
        );

        expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
          [
            expect.objectContaining({
              quantity: expectedDecimal,
              type: TransactionType.PURCHASE_RECEIPT,
            }),
          ],
          mockPrismaService,
        );
      },
    );
  });
});
