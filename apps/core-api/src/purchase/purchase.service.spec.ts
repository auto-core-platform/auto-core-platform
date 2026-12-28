import { Test, TestingModule } from '@nestjs/testing';
import { PurchaseService } from './purchase.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { SalesPickService } from '../sales/sales-order/sales-pick.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteService } from '../site/site.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  PartsReservationStatus,
  PurchaseOrderStatus,
  TransactionType,
  Prisma,
} from '@prisma/client';
import { PurchaseReceiptService } from './purchase-receipt.service.js';
import { SupplierReturnReceiptService } from './supplier-return/supplier-return-receipt.service.js';
import { PurchaseProposeDraftService } from './purchase-propose-draft.service.js';
import {
  passThroughPurchaseOrderCreateSavepoint,
  resetPurchaseOrderCreateSavepointPortForTests,
  setPurchaseOrderCreateSavepointPortForTests,
} from './purchase-order-create-savepoint.js';

import Decimal = Prisma.Decimal;

describe('PurchaseService', () => {
  let service: PurchaseService;

  beforeAll(() => {
    setPurchaseOrderCreateSavepointPortForTests(
      passThroughPurchaseOrderCreateSavepoint,
    );
  });

  afterAll(() => {
    resetPurchaseOrderCreateSavepointPortForTests();
  });

  const mockPrismaService = {
    $transaction: jest
      .fn()
      .mockImplementation((cb: (tx: any) => any) => cb(mockPrismaService)),
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    site: {
      findMany: jest.fn().mockResolvedValue([{ id: 'site-1' }]),
    },
    vendor: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
    },
    purchaseInvoiceLine: { findMany: jest.fn().mockResolvedValue([]) },
    purchaseOrder: {
      create: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      update: jest.fn(),
      updateMany: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      count: jest.fn(),
    },
    purchaseInvoice: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    purchaseOrderSequence: {
      findFirst: jest.fn().mockResolvedValue({ id: 'seq-1', current: 0 }),
      create: jest.fn().mockResolvedValue({}),
      upsert: jest.fn().mockResolvedValue({ current: 1 }),
    },
    purchaseOrderItem: {
      findFirst: jest.fn(),
      deleteMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'poi1',
          quantity: 10,
          quantity_received: 0,
          catalog_item_id: 'item1',
          unit_cost: 50,
        },
      ]),
    },
    catalogItem: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    vendorArticle: {
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      createMany: jest.fn(),
      findFirst: jest.fn(),
    },
    partsReservation: {
      findMany: jest.fn(),
      updateMany: jest.fn(),
    },
    partsRequisition: {
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    storageLocation: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    purchaseReceiptLine: {
      createMany: jest.fn(),
    },
    purchaseReceipt: {
      create: jest.fn().mockResolvedValue({ id: 'receipt-1' }),
      findMany: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
    },
    tenantMember: {
      findFirst: jest.fn(),
    },
    siteMembership: {
      findFirst: jest.fn(),
    },
  };

  const mockLedgerService = {
    recordTransaction: jest.fn(),
    recordTransactions: jest.fn().mockResolvedValue([]),
  };

  const mockTenantContextService = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-user-1' }),
  };

  const mockSiteContextService = {
    getSiteId: jest.fn().mockResolvedValue('site-1'),
    listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchaseService,
        PurchaseReceiptService,
        {
          provide: SupplierReturnReceiptService,
          useValue: { record: jest.fn() },
        },
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: LedgerService, useValue: mockLedgerService },
        { provide: TenantContextService, useValue: mockTenantContextService },
        { provide: SiteContextService, useValue: mockSiteContextService },
        { provide: AtpService, useValue: { reserveOnHand: jest.fn() } },
        {
          provide: SalesPickService,
          useValue: {
            reserveReceivedInTx: jest.fn(),
            lockForReceipt: jest.fn(),
          },
        },
        {
          provide: PushNotifierService,
          useValue: { enqueueInTx: jest.fn(), wakeUp: jest.fn() },
        },
        {
          provide: SiteService,
          useValue: {
            resolveDefaultSiteId: jest.fn().mockResolvedValue('site-1'),
          },
        },
        {
          provide: PurchaseProposeDraftService,
          useValue: {
            applyDraft: jest.fn(),
            buildExecutionContext: jest.fn(),
          },
        },
      ],
    }).compile();

    service = module.get<PurchaseService>(PurchaseService);

    jest.clearAllMocks();
    mockPrismaService.purchaseOrder.findFirst.mockReset();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('createPurchaseOrder', () => {
    it('should throw if vendor not found', async () => {
      mockPrismaService.vendor.findFirst.mockResolvedValue(null);
      await expect(service.createPurchaseOrder('v1', [])).rejects.toThrow(
        NotFoundException,
      );
    });

    it('AUT-2574: refuses a new order for an inactive vendor with 409', async () => {
      mockPrismaService.vendor.findFirst.mockResolvedValue({
        id: 'v1',
        name: 'Gone Vendor',
        is_active: false,
        supportedBrands: [],
      });
      await expect(
        service.createPurchaseOrder('v1', [
          { catalogItemId: 'item1', quantity: 1, unitCost: 10 },
        ]),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_ORDER_VENDOR_INACTIVE' },
        status: 409,
      });
    });

    it('should throw if brand not supported', async () => {
      mockPrismaService.vendor.findFirst.mockResolvedValue({
        id: 'v1',
        name: 'VW Vendor',
        supportedBrands: [{ id: 'brand_vw', name: 'VW' }],
      });
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item1',
          brand: { id: 'brand_bmw', name: 'BMW' },
          brand_id: 'brand_bmw',
        },
      ]);

      await expect(
        service.createPurchaseOrder('v1', [
          { catalogItemId: 'item1', quantity: 1, unitCost: 10 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it.each([
      ['pcs', 13.5, 'STOCK_QUANTITY_NOT_WHOLE'],
      ['l', 13.5, null],
      ['pcs', 13, null],
    ])(
      'AUT-2553: %s quantity %s whole-unit check (%s)',
      async (unit, quantity, code) => {
        mockPrismaService.vendor.findFirst.mockResolvedValue({
          id: 'v1',
          name: 'VW Vendor',
          supportedBrands: [],
        });
        mockPrismaService.catalogItem.findMany.mockResolvedValue([
          { id: 'item1', unit, brand: null, brand_id: null },
        ]);
        mockPrismaService.purchaseOrder.create.mockResolvedValue({
          id: 'po1',
          order_number: 'PO-2024-001',
          status: PurchaseOrderStatus.DRAFT,
        });

        const result = service.createPurchaseOrder('v1', [
          { catalogItemId: 'item1', quantity, unitCost: 10 },
        ]);

        if (code) {
          await expect(result).rejects.toMatchObject({
            response: { code },
          });
          expect(mockPrismaService.purchaseOrder.create).not.toHaveBeenCalled();
        } else {
          await expect(result).resolves.toMatchObject({ id: 'po1' });
        }
      },
    );

    it('should create PO if brand supported', async () => {
      mockPrismaService.vendor.findFirst.mockResolvedValue({
        id: 'v1',
        name: 'VW Vendor',
        supportedBrands: [{ id: 'brand_vw', name: 'VW' }],
      });
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item1',
          brand: { id: 'brand_vw', name: 'VW' },
          brand_id: 'brand_vw',
        },
      ]);
      mockPrismaService.purchaseOrder.create.mockResolvedValue({
        id: 'po1',
        order_number: 'PO-2024-001',
        status: PurchaseOrderStatus.DRAFT,
      });

      const result = await service.createPurchaseOrder('v1', [
        { catalogItemId: 'item1', quantity: 1, unitCost: 10 },
      ]);
      expect(result.id).toBe('po1');
      expect(mockPrismaService.purchaseOrder.create).toHaveBeenCalled();
    });

    it('should use secure random number generator for order number', async () => {
      mockPrismaService.vendor.findFirst.mockResolvedValue({
        id: 'v1',
        name: 'VW Vendor',
        supportedBrands: [{ id: 'brand_vw', name: 'VW' }],
      });
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item1',
          brand: { id: 'brand_vw', name: 'VW' },
          brand_id: 'brand_vw',
        },
      ]);
      mockPrismaService.purchaseOrder.create.mockResolvedValue({
        id: 'po1',
        order_number: 'PO-2024-001',
        status: PurchaseOrderStatus.DRAFT,
      });

      const mathRandomSpy = jest.spyOn(Math, 'random');

      await service.createPurchaseOrder('v1', [
        { catalogItemId: 'item1', quantity: 1, unitCost: 10 },
      ]);

      expect(mathRandomSpy).not.toHaveBeenCalled();

      // Verify order number format in the create call arguments
      const createCallArgs =
        mockPrismaService.purchaseOrder.create.mock.calls[0][0];
      expect(createCallArgs.data.order_number).toMatch(/^PO-\d{4}-\d{4}$/);

      mathRandomSpy.mockRestore();
    });
  });

  describe('findOne', () => {
    it('lists the live bills of the order by ER number, draft bills by vendor number', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        items: [],
      });
      mockPrismaService.purchaseInvoice.findMany.mockResolvedValue([
        {
          id: 'b1',
          invoice_number: 'ER-2026-0001',
          vendor_invoice_number: 'V1',
        },
        { id: 'b2', invoice_number: null, vendor_invoice_number: 'V2' },
      ]);

      const result = await service.findOne('po-1');

      expect(result.invoices).toEqual([
        { id: 'b1', number: 'ER-2026-0001' },
        { id: 'b2', number: 'V2' },
      ]);
      expect(mockPrismaService.purchaseInvoice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { not: 'CANCELLED' },
            lines: {
              some: { purchase_order_item: { purchase_order_id: 'po-1' } },
            },
          }),
        }),
      );
    });

    it('returns no invoices for an order without bills', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-2',
        items: [],
      });
      mockPrismaService.purchaseInvoice.findMany.mockResolvedValue([]);
      expect((await service.findOne('po-2')).invoices).toEqual([]);
    });
  });

  describe('listReceipts', () => {
    it('maps receipts of the order with delivery note, date and user', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'order1',
        status: 'PARTIAL',
        items: [],
      });
      mockPrismaService.purchaseReceipt.findMany.mockResolvedValue([
        {
          id: 'r1',
          delivery_note_number: 'LS-4711',
          received_on: new Date('2026-12-01T00:00:00.000Z'),
          note: null,
          createdAt: new Date('2026-12-01T09:00:00.000Z'),
          received_by_user: {
            id: 'u1',
            firstName: 'Anna',
            lastName: 'Teile',
            email: 'a@example.test',
          },
          lines: [
            {
              id: 'l1',
              purchase_order_item_id: 'poi1',
              quantity: new Decimal(6),
            },
          ],
        },
      ]);

      const result = await service.listReceipts('order1');

      expect(mockPrismaService.purchaseReceipt.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', purchase_order_id: 'order1' },
        }),
      );
      expect(result).toEqual([
        expect.objectContaining({
          delivery_note_number: 'LS-4711',
          received_on: '2026-12-01',
          received_by: { id: 'u1', name: 'Anna Teile' },
          lines: [{ purchase_order_item_id: 'poi1', quantity: 6 }],
          reversed: null,
          // No link to a ledger row: an older receipt cannot be reversed.
          reversal_block: 'PURCHASE_RECEIPT_REVERSAL_UNLINKED',
        }),
      ]);
    });

    it('returns 404 for an order outside the active site', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(null);

      await expect(service.listReceipts('other')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockPrismaService.purchaseReceipt.findMany).not.toHaveBeenCalled();
    });
  });

  describe('receiveItems', () => {
    it('should receive items and record ledger transaction', async () => {
      const mockPO = {
        id: 'order1',
        order_number: 'PO-1',
        status: PurchaseOrderStatus.SENT,
        items: [
          {
            id: 'poi1',
            catalog_item_id: 'item1',
            quantity: 10,
            quantity_received: 0,
            quantity_invoiced: new Prisma.Decimal(0),
            unit_cost: 50,
          },
        ],
      };

      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(mockPO);
      mockPrismaService.purchaseOrder.findUnique.mockResolvedValue({
        ...mockPO,
        items: [{ ...mockPO.items[0], quantity_received: 5 }],
      });
      mockPrismaService.storageLocation.findMany.mockResolvedValue([
        { id: 'loc1', type: 'warehouse' },
      ]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValue({
        id: 'bin1',
        type: 'bin',
        parent_id: 'loc1',
        deletedAt: null,
      });
      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.purchaseOrder.update.mockResolvedValue({});

      await service.receiveItems('order1', [{ itemId: 'poi1', quantity: 5 }]);

      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: 'poi1',
          tenant_id: 'tenant-1',
          quantity_received: new Decimal(0),
        },
        data: { quantity_received: { increment: new Decimal(5) } },
      });

      expect(mockLedgerService.recordTransactions).toHaveBeenCalledTimes(1);
      expect(mockLedgerService.recordTransactions).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            itemId: 'item1',
            locationId: 'bin1',
            quantity: new Decimal(5),
            type: TransactionType.PURCHASE_RECEIPT,
            costBasis: 50,
          }),
        ],
        expect.anything(),
      );
    });

    it('returns 409 when the purchase order item was updated concurrently', async () => {
      const mockPO = {
        id: 'order1',
        order_number: 'PO-1',
        status: PurchaseOrderStatus.SENT,
        items: [
          {
            id: 'poi1',
            catalog_item_id: 'item1',
            quantity: 10,
            quantity_received: 0,
            unit_cost: 50,
            parts_reservation: null,
          },
        ],
      };

      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(mockPO);
      mockPrismaService.storageLocation.findMany.mockResolvedValue([
        { id: 'loc1', type: 'warehouse' },
      ]);
      mockPrismaService.storageLocation.findFirst.mockResolvedValue({
        id: 'bin1',
        type: 'bin',
        parent_id: 'loc1',
        deletedAt: null,
      });
      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(
        service.receiveItems('order1', [{ itemId: 'poi1', quantity: 10 }]),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('markAsSent', () => {
    it('transitions DRAFT to SENT with an expected-from guard', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockImplementation(
        async (args: { include?: unknown }) => {
          const include = args?.include as
            { items?: { select?: unknown } } | undefined;
          if (include?.items?.select) {
            return {
              id: 'po-1',
              site_id: 'site-1',
              status: PurchaseOrderStatus.DRAFT,
              vendor: { is_active: true },
              items: [{ id: 'item-1', parts_reservation: null }],
            };
          }
          return {
            id: 'po-1',
            status: PurchaseOrderStatus.SENT,
            vendor: true,
            items: [],
          };
        },
      );
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.markAsSent('po-1');

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'po-1',
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: PurchaseOrderStatus.DRAFT,
        },
        data: { status: PurchaseOrderStatus.SENT, sent_at: expect.any(Date) },
      });
    });

    it('orders linked reservation slices and recomputes the requisition', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockImplementation(
        async (args: { include?: unknown }) => {
          const include = args?.include as
            { items?: { select?: unknown } } | undefined;
          if (include?.items?.select) {
            return {
              id: 'po-1',
              site_id: 'site-1',
              status: PurchaseOrderStatus.DRAFT,
              vendor: { is_active: true },
              items: [
                {
                  parts_reservation: {
                    id: 'reservation-1',
                    requisition_line: { requisition_id: 'requisition-1' },
                  },
                },
              ],
            };
          }
          return {
            id: 'po-1',
            status: PurchaseOrderStatus.SENT,
            vendor: true,
            items: [],
          };
        },
      );
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.partsReservation.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.partsReservation.findMany.mockResolvedValue([
        {
          status: PartsReservationStatus.ORDERED,
          quantity: new Prisma.Decimal(4),
          quantity_consumed: new Prisma.Decimal(0),
          quantity_returned: new Prisma.Decimal(0),
          quantity_staged: new Prisma.Decimal(0),
        },
      ]);
      mockPrismaService.partsRequisition.findFirst.mockResolvedValue({
        status: 'DRAFT',
      });
      mockPrismaService.partsRequisition.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.markAsSent('po-1');

      expect(
        mockPrismaService.partsReservation.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          tenant_id: 'tenant-1',
          id: { in: ['reservation-1'] },
          status: PartsReservationStatus.OPEN,
        },
        data: { status: PartsReservationStatus.ORDERED },
      });
      expect(
        mockPrismaService.partsRequisition.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: 'requisition-1',
          tenant_id: 'tenant-1',
          status: 'DRAFT',
        },
        data: { status: 'ORDERED' },
      });
    });

    it('AUT-1559: rejects a DRAFT order without items with 422 PURCHASE_ORDER_NO_ITEMS and does not update', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        vendor: { is_active: true },
        items: [],
      });

      await expect(service.markAsSent('po-1')).rejects.toMatchObject({
        status: 422,
        response: { code: 'PURCHASE_ORDER_NO_ITEMS' },
      });
      expect(mockPrismaService.purchaseOrder.updateMany).not.toHaveBeenCalled();
      expect(mockPrismaService.purchaseOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: expect.any(String) }),
        }),
      );
    });

    it('returns 409 when markAsSent loses the DRAFT race', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        vendor: { is_active: true },
        items: [{ id: 'item-1', parts_reservation: null }],
      });
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.markAsSent('po-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('returns 409 when the purchase order is deleted after the request starts', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({ id: 'po-1' })
        .mockResolvedValueOnce(null);

      await expect(service.markAsSent('po-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });

  describe('findAll', () => {
    it('should return all orders by default when no filter is specified', async () => {
      mockPrismaService.purchaseOrder.findMany.mockResolvedValue([]);
      await service.findAll();
      expect(mockPrismaService.purchaseOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', site_id: 'site-1' },
        }),
      );
    });

    it('should filter by open status explicitly', async () => {
      mockPrismaService.purchaseOrder.findMany.mockResolvedValue([]);
      await service.findAll('open');
      expect(mockPrismaService.purchaseOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            status: {
              in: [
                PurchaseOrderStatus.DRAFT,
                PurchaseOrderStatus.SENT,
                PurchaseOrderStatus.PARTIAL,
              ],
            },
          },
        }),
      );
    });

    it('should return all if filter is all', async () => {
      mockPrismaService.purchaseOrder.findMany.mockResolvedValue([]);
      await service.findAll('all');
      expect(mockPrismaService.purchaseOrder.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', site_id: 'site-1' },
        }),
      );
    });
  });

  describe('remove', () => {
    it('should delete DRAFT purchase order with no received or invoiced items', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.DRAFT,
        items: [
          {
            quantity_received: 0,
            quantity_invoiced: 0,
            purchase_invoice_lines: [],
          },
        ],
      });
      mockPrismaService.purchaseOrderItem.deleteMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.purchaseOrder.deleteMany.mockResolvedValue({
        id: 'po-1',
        count: 1,
      });

      await service.remove('po-1');

      expect(
        mockPrismaService.purchaseOrderItem.deleteMany,
      ).toHaveBeenCalledWith({
        where: { purchase_order_id: 'po-1', tenant_id: 'tenant-1' },
      });
      expect(mockPrismaService.purchaseOrder.deleteMany).toHaveBeenCalledWith({
        where: {
          id: 'po-1',
          tenant_id: 'tenant-1',
          status: PurchaseOrderStatus.DRAFT,
        },
      });
    });

    it('should block deleting non-draft purchase order', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-2',
        status: PurchaseOrderStatus.PARTIAL,
        items: [],
      });

      await expect(service.remove('po-2')).rejects.toThrow(ConflictException);
    });

    it('should block deleting purchase order with received items', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-3',
        status: PurchaseOrderStatus.DRAFT,
        items: [
          {
            quantity_received: 1,
            quantity_invoiced: 0,
            purchase_invoice_lines: [],
          },
        ],
      });

      await expect(service.remove('po-3')).rejects.toThrow(ConflictException);
    });

    it('should block deleting purchase order with invoiced items', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-4',
        status: PurchaseOrderStatus.DRAFT,
        items: [
          {
            quantity_received: 0,
            quantity_invoiced: 0,
            purchase_invoice_lines: [{ id: 'pil-1' }],
          },
        ],
      });

      await expect(service.remove('po-4')).rejects.toThrow(BadRequestException);
      expect(
        mockPrismaService.purchaseOrderItem.deleteMany,
      ).not.toHaveBeenCalled();
      expect(mockPrismaService.purchaseOrder.deleteMany).not.toHaveBeenCalled();
    });
  });

  describe('getPurchaseOrderItems', () => {
    it('should return all items for a valid purchase order', async () => {
      const mockItems = [{ id: 'item1' }, { id: 'item2' }];
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        items: mockItems,
      });

      const result = await service.getPurchaseOrderItems('po-1');

      expect(mockPrismaService.purchaseOrder.findFirst).toHaveBeenCalledWith({
        where: { id: 'po-1', tenant_id: 'tenant-1', site_id: 'site-1' },
        include: {
          items: {
            orderBy: [{ line_no: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            include: { catalog_item: true },
          },
        },
      });
      expect(result).toEqual(mockItems);
    });

    it('should throw NotFoundException if purchase order does not exist', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(null);

      await expect(service.getPurchaseOrderItems('po-unknown')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('getPurchaseOrderItem', () => {
    it('should return a specific item for a valid purchase order', async () => {
      const mockItem = { id: 'item1', purchase_order_id: 'po-1' };
      mockPrismaService.purchaseOrderItem.findFirst.mockResolvedValue(mockItem);

      const result = await service.getPurchaseOrderItem('po-1', 'item1');

      expect(
        mockPrismaService.purchaseOrderItem.findFirst,
      ).toHaveBeenCalledWith({
        where: {
          id: 'item1',
          purchase_order_id: 'po-1',
          tenant_id: 'tenant-1',
        },
        include: { catalog_item: true },
      });
      expect(result).toEqual(mockItem);
    });

    it('should throw NotFoundException if item does not exist', async () => {
      mockPrismaService.purchaseOrderItem.findFirst.mockResolvedValue(null);

      await expect(
        service.getPurchaseOrderItem('po-1', 'item-unknown'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('addItemsToPurchaseOrder', () => {
    it('should throw if purchase order not found', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(null);
      await expect(
        service.addItemsToPurchaseOrder('po-unknown', [
          { catalogItemId: 'item-1', quantity: 1, unitCost: 10 },
        ]),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw on duplicate items in request', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        vendor: { supportedBrands: [] },
        items: [],
      });

      await expect(
        service.addItemsToPurchaseOrder('po-1', [
          { catalogItemId: 'item-1', quantity: 1, unitCost: 10 },
          { catalogItemId: 'item-1', quantity: 2, unitCost: 10 },
        ]),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if item is already in purchase order', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        vendor: {
          supportedBrands: [{ id: 'brand-1', name: 'Brand 1' }],
        },
        items: [{ catalog_item_id: 'item-1' }],
      });
      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          name: 'Oil Filter',
          brand_id: 'brand-1',
          brand: { id: 'brand-1', name: 'Brand 1' },
        },
      ]);

      await expect(
        service.addItemsToPurchaseOrder('po-1', [
          { catalogItemId: 'item-1', quantity: 1, unitCost: 10 },
        ]),
      ).rejects.toThrow('already in this purchase order');
    });

    it('should add items successfully', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          vendor: {
            id: 'v-1',
            name: 'Vendor',
            supportedBrands: [{ id: 'brand-1', name: 'Brand 1' }],
          },
          items: [],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          items: [{ quantity: 2, quantity_received: 0 }],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          items: [{ id: 'poi-new', catalog_item_id: 'item-1' }],
        });

      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          brand_id: 'brand-1',
          brand: { id: 'brand-1', name: 'Brand 1' },
        },
      ]);
      mockPrismaService.purchaseOrderItem.create.mockResolvedValue({
        id: 'poi-new',
      });

      const result = await service.addItemsToPurchaseOrder('po-1', [
        { catalogItemId: 'item-1', quantity: 2, unitCost: 15 },
      ]);

      expect(result).toBeDefined();
      expect(mockPrismaService.purchaseOrderItem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          purchase_order_id: 'po-1',
          catalog_item_id: 'item-1',
          quantity: 2,
          unit_cost: 15,
        }),
      });
    });

    it('creates a line without unit cost when none is given (AUT-2327)', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          vendor: {
            id: 'v-1',
            name: 'Vendor',
            supportedBrands: [{ id: 'brand-1', name: 'Brand 1' }],
          },
          items: [],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          items: [{ quantity: 2, quantity_received: 0 }],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          items: [{ id: 'poi-new', catalog_item_id: 'item-1' }],
        });

      mockPrismaService.catalogItem.findMany.mockResolvedValue([
        {
          id: 'item-1',
          brand_id: 'brand-1',
          brand: { id: 'brand-1', name: 'Brand 1' },
        },
      ]);
      mockPrismaService.purchaseOrderItem.create.mockResolvedValue({
        id: 'poi-new',
      });

      const result = await service.addItemsToPurchaseOrder('po-1', [
        { catalogItemId: 'item-1', quantity: 2 },
      ]);

      expect(result).toBeDefined();
      expect(
        mockPrismaService.purchaseOrderItem.create.mock.calls[0][0].data
          .unit_cost,
      ).toBeUndefined();
      expect(mockPrismaService.purchaseOrderItem.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          purchase_order_id: 'po-1',
          catalog_item_id: 'item-1',
          quantity: 2,
        }),
      });
    });
  });

  describe('updatePurchaseOrderItem', () => {
    it.each([
      ['an ordered line', [], 1],
      ['a replacement line', [{ id: 'link-1' }], 0],
    ])(
      'AUT-3294: a price added to %s of a sent order flags the order',
      async (_name, replaces, flagged) => {
        const item = {
          id: 'item-1',
          quantity: new Decimal(2),
          quantity_received: new Decimal(0),
          unit_cost: null,
          parts_reservation: null,
          replaces,
        };
        mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
          id: 'po-1',
          status: PurchaseOrderStatus.SENT,
          sent_at: new Date('2026-03-01T10:00:00Z'),
          items: [item],
        });
        mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
          count: 1,
        });
        mockPrismaService.purchaseOrder.updateMany.mockClear();

        await service.updatePurchaseOrderItem('po-1', 'item-1', {
          unitCost: 5,
        });

        const flags =
          mockPrismaService.purchaseOrder.updateMany.mock.calls.filter(
            ([args]) => 'supplier_change_pending' in args.data,
          );
        expect(flags).toHaveLength(flagged);
      },
    );

    it('AUT-2553: rejects a fractional quantity for a piece item', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.DRAFT,
        items: [
          {
            id: 'item-1',
            catalog_item_id: 'cat-1',
            quantity: 5,
            quantity_received: 0,
            parts_reservation: null,
          },
        ],
      });
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        unit: 'pcs',
      });

      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { quantity: 13.5 }),
      ).rejects.toMatchObject({
        response: { code: 'STOCK_QUANTITY_NOT_WHOLE' },
      });
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('should update item quantity and unit cost', async () => {
      mockPrismaService.catalogItem.findFirst.mockResolvedValue({
        unit: 'pcs',
      });
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          items: [
            {
              id: 'item-1',
              quantity: 5,
              quantity_received: 0,
              parts_reservation: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          items: [
            {
              id: 'item-1',
              quantity: 10,
              quantity_received: 0,
              parts_reservation: null,
            },
          ],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          items: [
            {
              id: 'item-1',
              quantity: 10,
              quantity_received: 0,
              parts_reservation: null,
            },
          ],
        });

      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
        count: 1,
      });

      const result = await service.updatePurchaseOrderItem('po-1', 'item-1', {
        quantity: 10,
        unitCost: 20,
      });

      expect(result).toBeDefined();
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: 'item-1',
          tenant_id: 'tenant-1',
          OR: [{ quantity_received: new Decimal(0) }, { unit_cost: null }],
        },
        data: { quantity: 10, unit_cost: 20 },
      });
    });

    it('should reject lowering an item below what its job reserved', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.DRAFT,
        items: [
          {
            id: 'item-1',
            quantity: 4,
            quantity_received: 0,
            parts_reservation: { id: 'res-1', quantity: 4, quantity_staged: 0 },
          },
        ],
      });

      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { quantity: 3 }),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject updating unit cost when item is already received', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.PARTIAL,
        items: [
          {
            id: 'item-1',
            quantity: 10,
            quantity_received: 5,
            parts_reservation: null,
          },
        ],
      });

      mockPrismaService.purchaseOrderItem.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { unitCost: 35 }),
      ).rejects.toThrow(ConflictException);
    });

    it('should reject reducing quantity below received quantity', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.PARTIAL,
        items: [
          {
            id: 'item-1',
            quantity: 10,
            quantity_received: 5,
            parts_reservation: null,
          },
        ],
      });

      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { quantity: 3 }),
      ).rejects.toThrow('Cannot reduce quantity below 5 already received');
    });
  });

  describe('deleteItemFromPurchaseOrder', () => {
    it('should reject deleting received item', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.PARTIAL,
        items: [{ id: 'item-1', quantity: 10, quantity_received: 2 }],
      });

      await expect(
        service.deleteItemFromPurchaseOrder('po-1', 'item-1'),
      ).rejects.toThrow('Cannot delete an item that has already been received');
    });

    it('should delete unreceived item', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          _count: { items: 1 },
          items: [{ id: 'item-1', quantity: 10, quantity_received: 0 }],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.DRAFT,
          items: [],
        })
        .mockResolvedValueOnce({
          id: 'po-1',
          items: [],
        });

      mockPrismaService.purchaseOrderItem.deleteMany.mockResolvedValue({
        count: 1,
      });

      const result = await service.deleteItemFromPurchaseOrder(
        'po-1',
        'item-1',
      );
      expect(result).toBeDefined();
      expect(
        mockPrismaService.purchaseOrderItem.deleteMany,
      ).toHaveBeenCalledWith({
        where: { id: 'item-1', tenant_id: 'tenant-1' },
      });
    });
  });

  describe('completed purchase order is read-only', () => {
    const completedPo = {
      id: 'po-1',
      status: PurchaseOrderStatus.COMPLETED,
      vendor: { supportedBrands: [] },
      items: [
        {
          id: 'item-1',
          catalog_item_id: 'item-1',
          quantity: 12,
          quantity_received: 12,
          parts_reservation: null,
        },
      ],
    };
    const readOnlyError = {
      response: { code: 'PURCHASE_ORDER_COMPLETED_READ_ONLY' },
    };

    beforeEach(() => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(completedPo);
    });

    it('rejects adding items with the read-only error code', async () => {
      await expect(
        service.addItemsToPurchaseOrder('po-1', [
          { catalogItemId: 'item-2', quantity: 2, unitCost: 10 },
        ]),
      ).rejects.toMatchObject(readOnlyError);
      expect(mockPrismaService.purchaseOrderItem.create).not.toHaveBeenCalled();
    });

    it('rejects changing an item quantity with the read-only error code', async () => {
      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { quantity: 122 }),
      ).rejects.toMatchObject(readOnlyError);
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).not.toHaveBeenCalled();
    });

    it('rejects deleting an item with the read-only error code', async () => {
      await expect(
        service.deleteItemFromPurchaseOrder('po-1', 'item-1'),
      ).rejects.toMatchObject(readOnlyError);
      expect(
        mockPrismaService.purchaseOrderItem.deleteMany,
      ).not.toHaveBeenCalled();
    });
  });

  describe('sent purchase orders are cancelled, never deleted (AUT-2575)', () => {
    const sentLine = {
      id: 'item-1',
      quantity: 10,
      quantity_received: 0,
      parts_reservation: null,
    };

    it('WHEN a sent order is deleted THEN 409 with the cancel hint and nothing is deleted', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.SENT,
        sent_at: new Date('2026-12-14T10:00:00.000Z'),
        items: [
          {
            quantity_received: 0,
            quantity_invoiced: 0,
            purchase_invoice_lines: [],
          },
        ],
      });

      await expect(service.remove('po-1')).rejects.toMatchObject({
        response: { code: 'PURCHASE_ORDER_SENT_USE_CANCEL' },
      });
      expect(mockPrismaService.purchaseOrder.deleteMany).not.toHaveBeenCalled();
    });

    it('WHEN a draft with sent_at (legacy fallback) is deleted THEN 409', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        status: PurchaseOrderStatus.DRAFT,
        sent_at: new Date('2026-12-14T10:00:00.000Z'),
        items: [],
      });

      await expect(service.remove('po-1')).rejects.toMatchObject({
        response: { code: 'PURCHASE_ORDER_SENT_USE_CANCEL' },
      });
      expect(mockPrismaService.purchaseOrder.deleteMany).not.toHaveBeenCalled();
    });

    it.each([PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL])(
      'WHEN the last line of a %s order is deleted THEN 409 PURCHASE_ORDER_LAST_ITEM_USE_CANCEL and the status is not touched',
      async (status) => {
        mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
          id: 'po-1',
          status,
          sent_at: new Date('2026-12-14T10:00:00.000Z'),
          _count: { items: 1 },
          items: [sentLine],
        });

        await expect(
          service.deleteItemFromPurchaseOrder('po-1', 'item-1'),
        ).rejects.toMatchObject({
          response: { code: 'PURCHASE_ORDER_LAST_ITEM_USE_CANCEL' },
        });
        expect(
          mockPrismaService.purchaseOrderItem.deleteMany,
        ).not.toHaveBeenCalled();
        expect(
          mockPrismaService.purchaseOrder.updateMany,
        ).not.toHaveBeenCalled();
      },
    );

    it('WHEN a line of a sent order with several lines is deleted THEN it stays SENT', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce({
          id: 'po-1',
          status: PurchaseOrderStatus.SENT,
          sent_at: new Date('2026-12-14T10:00:00.000Z'),
          _count: { items: 2 },
          items: [sentLine],
        })
        .mockResolvedValue({
          id: 'po-1',
          status: PurchaseOrderStatus.SENT,
          items: [{ quantity: 4, quantity_received: 0 }],
        });
      mockPrismaService.purchaseOrderItem.deleteMany.mockResolvedValue({
        count: 1,
      });

      await service.deleteItemFromPurchaseOrder('po-1', 'item-1');

      // No status change; only the note that the supplier has an old version (AUT-3294).
      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledTimes(
        1,
      );
      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith({
        where: { id: 'po-1', tenant_id: 'tenant-1' },
        data: {
          supplier_change_pending: true,
          supplier_change_since: new Date('2026-12-14T10:00:00.000Z'),
        },
      });
    });
  });

  describe('cancel (AUT-2575)', () => {
    const sentAt = new Date('2026-12-14T10:00:00.000Z');
    const reservation = (over: Record<string, unknown> = {}) => ({
      id: 'res-1',
      status: 'ORDERED',
      quantity: new Prisma.Decimal(4),
      quantity_staged: new Prisma.Decimal(0),
      quantity_received: new Prisma.Decimal(0),
      quantity_consumed: new Prisma.Decimal(0),
      quantity_returned: new Prisma.Decimal(0),
      requisition_line: null,
      ...over,
    });
    const order = (status: PurchaseOrderStatus, extra = {}) => ({
      id: 'po-1',
      status,
      sent_at: sentAt,
      items: [{ id: 'item-1', parts_reservation: reservation() }],
      ...extra,
    });

    beforeEach(() => {
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrismaService.partsReservation.updateMany.mockResolvedValue({
        count: 1,
      });
    });

    it.each([PurchaseOrderStatus.SENT, PurchaseOrderStatus.PARTIAL])(
      'WHEN a %s order is cancelled with a reason THEN it becomes CANCELLED with reason and time, open reservations are released',
      async (status) => {
        mockPrismaService.purchaseOrder.findFirst
          .mockResolvedValueOnce(order(status))
          .mockResolvedValueOnce({
            ...order(PurchaseOrderStatus.CANCELLED),
            vendor: {},
            items: [],
          });

        await service.cancel('po-1', 'Lieferant liefert nicht mehr');

        expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith(
          {
            where: expect.objectContaining({
              id: 'po-1',
              tenant_id: 'tenant-1',
              status,
            }),
            data: {
              status: PurchaseOrderStatus.CANCELLED,
              cancelled_at: expect.any(Date),
              cancel_reason: 'Lieferant liefert nicht mehr',
              supplier_change_pending: true,
              supplier_change_since: sentAt,
            },
          },
        );
        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledWith({
          where: expect.objectContaining({ id: { in: ['res-1'] } }),
          data: expect.objectContaining({
            status: 'CANCELLED',
            purchase_order_item_id: null,
          }),
        });
        expect(
          mockPrismaService.purchaseOrder.deleteMany,
        ).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['staged in the tote', 'ORDERED', 1, 0, 'STAGED'],
      ['already issued', 'STAGED', 0, 1, 'FULFILLED'],
    ])(
      'WHEN a slice is partly delivered (%s) THEN it shrinks to the delivery and stays linked (AUT-3283)',
      async (_name, status, staged, consumed, nextStatus) => {
        mockPrismaService.purchaseOrder.findFirst
          .mockResolvedValueOnce(
            order(PurchaseOrderStatus.PARTIAL, {
              items: [
                {
                  id: 'item-1',
                  parts_reservation: reservation({
                    status,
                    quantity_received: new Prisma.Decimal(1),
                    quantity_staged: new Prisma.Decimal(staged),
                    quantity_consumed: new Prisma.Decimal(consumed),
                  }),
                },
              ],
            }),
          )
          .mockResolvedValueOnce({
            ...order(PurchaseOrderStatus.CANCELLED),
            vendor: {},
            items: [],
          });

        await service.cancel('po-1', 'Rest entfällt');

        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledTimes(1);
        expect(
          mockPrismaService.partsReservation.updateMany,
        ).toHaveBeenCalledWith({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            id: 'res-1',
          }),
          data: { quantity: new Prisma.Decimal(1), status: nextStatus },
        });
      },
    );

    it('WHEN a partly delivered slice changed concurrently THEN 409', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(
        order(PurchaseOrderStatus.PARTIAL, {
          items: [
            {
              id: 'item-1',
              parts_reservation: reservation({
                quantity_received: new Prisma.Decimal(1),
              }),
            },
          ],
        }),
      );
      mockPrismaService.partsReservation.updateMany.mockResolvedValue({
        count: 0,
      });

      await expect(service.cancel('po-1', 'Grund')).rejects.toThrow(
        ConflictException,
      );
    });

    it('WHEN a fully delivered slice is on a cancelled order THEN it is not touched', async () => {
      mockPrismaService.purchaseOrder.findFirst
        .mockResolvedValueOnce(
          order(PurchaseOrderStatus.PARTIAL, {
            items: [
              {
                id: 'item-1',
                parts_reservation: reservation({
                  status: 'STAGED',
                  quantity_received: new Prisma.Decimal(4),
                  quantity_staged: new Prisma.Decimal(4),
                }),
              },
            ],
          }),
        )
        .mockResolvedValueOnce({
          ...order(PurchaseOrderStatus.CANCELLED),
          vendor: {},
          items: [],
        });

      await service.cancel('po-1', 'Rest entfällt');

      expect(
        mockPrismaService.partsReservation.updateMany,
      ).not.toHaveBeenCalled();
      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: PurchaseOrderStatus.PARTIAL,
          }),
          data: expect.objectContaining({
            status: PurchaseOrderStatus.CANCELLED,
            cancel_reason: 'Rest entfällt',
          }),
        }),
      );
    });

    it.each([
      [PurchaseOrderStatus.DRAFT, null, 'PURCHASE_ORDER_CANCEL_NOT_ALLOWED'],
      [
        PurchaseOrderStatus.COMPLETED,
        sentAt,
        'PURCHASE_ORDER_COMPLETED_READ_ONLY',
      ],
      [
        PurchaseOrderStatus.CANCELLED,
        sentAt,
        'PURCHASE_ORDER_CANCELLED_READ_ONLY',
      ],
    ])(
      'WHEN a %s order is cancelled THEN 409 %s',
      async (status, sent, code) => {
        mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(
          order(status, { sent_at: sent }),
        );

        await expect(service.cancel('po-1', 'Grund')).rejects.toMatchObject({
          response: { code },
        });
        expect(
          mockPrismaService.purchaseOrder.updateMany,
        ).not.toHaveBeenCalled();
      },
    );

    it('WHEN the order does not exist THEN 404', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(null);

      await expect(service.cancel('po-x', 'Grund')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('cancelled purchase order is read-only (AUT-2575)', () => {
    const cancelledPo = {
      id: 'po-1',
      status: PurchaseOrderStatus.CANCELLED,
      sent_at: new Date('2026-12-14T10:00:00.000Z'),
      vendor: { supportedBrands: [] },
      _count: { items: 2 },
      items: [
        {
          id: 'item-1',
          catalog_item_id: 'item-1',
          quantity: 12,
          quantity_received: 0,
          parts_reservation: null,
        },
      ],
    };
    const readOnlyError = {
      response: { code: 'PURCHASE_ORDER_CANCELLED_READ_ONLY' },
    };

    beforeEach(() => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue(cancelledPo);
    });

    it('rejects adding, changing and deleting lines with 409', async () => {
      await expect(
        service.addItemsToPurchaseOrder('po-1', [
          { catalogItemId: 'item-2', quantity: 2, unitCost: 10 },
        ]),
      ).rejects.toMatchObject(readOnlyError);
      await expect(
        service.updatePurchaseOrderItem('po-1', 'item-1', { quantity: 3 }),
      ).rejects.toMatchObject(readOnlyError);
      await expect(
        service.deleteItemFromPurchaseOrder('po-1', 'item-1'),
      ).rejects.toMatchObject(readOnlyError);
      expect(mockPrismaService.purchaseOrderItem.create).not.toHaveBeenCalled();
      expect(
        mockPrismaService.purchaseOrderItem.updateMany,
      ).not.toHaveBeenCalled();
      expect(
        mockPrismaService.purchaseOrderItem.deleteMany,
      ).not.toHaveBeenCalled();
    });

    it('rejects a delivery date change with 409', async () => {
      await expect(
        service.updatePurchaseOrder('po-1', {
          expectedDeliveryDate: '2026-12-24',
        }),
      ).rejects.toMatchObject(readOnlyError);
    });

    it('rejects a goods receipt with 409', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        ...cancelledPo,
        site_id: 'site-1',
      });

      await expect(
        service.receiveItems('po-1', [{ itemId: 'item-1', quantity: 1 }]),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_ORDER_NOT_RECEIVABLE' },
      });
    });
  });

  describe('updatePurchaseOrder (expected delivery date)', () => {
    const open = (status: PurchaseOrderStatus) =>
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status,
        items: [],
        createdAt: new Date('2026-01-05T09:00:00.000Z'),
        expected_delivery_date: null,
      });

    it('WHEN a delivery day is set on a sent order THEN it is stored as a calendar date', async () => {
      open(PurchaseOrderStatus.SENT);
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.updatePurchaseOrder('po-1', {
        expectedDeliveryDate: '2026-12-24',
      });

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'po-1',
          tenant_id: 'tenant-1',
          status: {
            notIn: [
              PurchaseOrderStatus.COMPLETED,
              PurchaseOrderStatus.CANCELLED,
            ],
          },
        },
        data: { expected_delivery_date: new Date('2026-12-24T00:00:00.000Z') },
      });
    });

    it('WHEN a delivery day lies before the order date THEN nothing is stored (AUT-3305)', async () => {
      open(PurchaseOrderStatus.SENT);

      await expect(
        service.updatePurchaseOrder('po-1', {
          expectedDeliveryDate: '2020-01-01',
        }),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_DELIVERY_BEFORE_ORDER_DATE' },
      });
      expect(mockPrismaService.purchaseOrder.updateMany).not.toHaveBeenCalled();
    });

    it('WHEN an implausible delivery day is confirmed THEN it is stored (AUT-3305)', async () => {
      open(PurchaseOrderStatus.SENT);
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.updatePurchaseOrder('po-1', {
        expectedDeliveryDate: '2020-01-01',
        confirmDeliveryDate: true,
      });

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            expected_delivery_date: new Date('2020-01-01T00:00:00.000Z'),
          },
        }),
      );
    });

    it('WHEN the delivery day is null THEN it is cleared', async () => {
      open(PurchaseOrderStatus.DRAFT);
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.updatePurchaseOrder('po-1', { expectedDeliveryDate: null });

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { expected_delivery_date: null } }),
      );
    });

    it('WHEN the order is completed THEN the delivery day is rejected with 409', async () => {
      open(PurchaseOrderStatus.COMPLETED);
      await expect(
        service.updatePurchaseOrder('po-1', {
          expectedDeliveryDate: '2026-12-24',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it.each(['0002-12-16', '2101-01-01'])(
      'WHEN the year of %s is implausible THEN it is rejected with 400',
      async (value) => {
        open(PurchaseOrderStatus.SENT);
        await expect(
          service.updatePurchaseOrder('po-1', { expectedDeliveryDate: value }),
        ).rejects.toBeInstanceOf(BadRequestException);
      },
    );

    it('WHEN the order completes concurrently THEN the update answers 409 instead of a silent no-op', async () => {
      open(PurchaseOrderStatus.SENT);
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 0,
      });
      await expect(
        service.updatePurchaseOrder('po-1', {
          expectedDeliveryDate: '2026-12-24',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('WHEN the date does not exist THEN it is rejected with 400', async () => {
      open(PurchaseOrderStatus.SENT);
      await expect(
        service.updatePurchaseOrder('po-1', {
          expectedDeliveryDate: '2026-02-31',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('updatePurchaseOrder (supplier remark, AUT-3299)', () => {
    beforeEach(() => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        items: [],
      });
    });

    it.each([
      ['  bitte vor 10 Uhr ', 'bitte vor 10 Uhr'],
      ['   ', null],
      [null, null],
    ])('WHEN %j is saved THEN %j is stored', async (input, stored) => {
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      await service.updatePurchaseOrder('po-1', { supplierNote: input });

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'po-1',
          tenant_id: 'tenant-1',
          status: PurchaseOrderStatus.DRAFT,
        },
        data: { supplier_note: stored },
      });
    });

    it('WHEN the order is no draft any more THEN the remark is rejected with 409', async () => {
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 0,
      });
      await expect(
        service.updatePurchaseOrder('po-1', { supplierNote: 'x' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('updatePurchaseOrder (retargeting)', () => {
    it('retargets purchase order when in DRAFT and caller has target site membership', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        vendor: { is_active: true },
        items: [],
      });
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'user-1' });
      mockPrismaService.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
      });
      mockPrismaService.siteMembership.findFirst.mockResolvedValue({
        id: 'sm-2',
      });
      mockPrismaService.$queryRaw.mockResolvedValue([
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
      ]);
      mockPrismaService.purchaseOrder.updateMany.mockResolvedValue({
        count: 1,
      });

      const result = await service.updatePurchaseOrder('po-1', {
        siteId: 'site-2',
        expectedSiteId: 'site-1',
      });

      expect(mockPrismaService.purchaseOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'po-1',
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            status: PurchaseOrderStatus.DRAFT,
          }),
          data: expect.objectContaining({
            site_id: 'site-2',
          }),
        }),
      );
    });

    it('rejects retargeting if purchase order is not in DRAFT status with 422', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.SENT,
        items: [],
      });

      await expect(
        service.updatePurchaseOrder('po-1', { siteId: 'site-2' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects retargeting if caller lacks target site membership with 422', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        vendor: { is_active: true },
        items: [],
      });
      mockPrismaService.user.findUnique.mockResolvedValue({ id: 'user-1' });
      mockPrismaService.tenantMember.findFirst.mockResolvedValue({
        id: 'tm-1',
      });
      mockPrismaService.siteMembership.findFirst.mockResolvedValue(null);

      await expect(
        service.updatePurchaseOrder('po-1', { siteId: 'site-2' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects retargeting with 409 if expectedSiteId does not match current site', async () => {
      mockPrismaService.purchaseOrder.findFirst.mockResolvedValue({
        id: 'po-1',
        site_id: 'site-1',
        status: PurchaseOrderStatus.DRAFT,
        vendor: { is_active: true },
        items: [],
      });

      await expect(
        service.updatePurchaseOrder('po-1', {
          siteId: 'site-2',
          expectedSiteId: 'stale-site',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
