import { plainToInstance } from 'class-transformer';
import { CreatePurchaseInvoiceDto } from './dto/create-purchase-invoice.dto.js';
import { Test, TestingModule } from '@nestjs/testing';
import { PurchaseInvoiceService } from './purchase-invoice.service.js';
import { PurchaseInvoicePaymentService } from './purchase-invoice-payment.service.js';
import { PurchaseInvoiceLifecycleService } from './purchase-invoice-lifecycle.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, PurchaseInvoiceStatus } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';

describe('PurchaseInvoiceService', () => {
  let service: PurchaseInvoiceService;
  let mockPrisma: any;
  let mockRealtime: any;
  let mockTenantContext: any;
  let mockPayments: any;
  let mockLifecycle: any;
  let mockSiteContext: any;

  beforeEach(async () => {
    mockPrisma = {
      $transaction: jest
        .fn()
        .mockImplementation((cb: (tx: any) => any) => cb(mockPrisma)),
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn().mockResolvedValue([]),
      supplierReturnLine: { findMany: jest.fn().mockResolvedValue([]) },
      purchaseReceipt: { findMany: jest.fn().mockResolvedValue([]) },
      vendor: {
        findFirst: jest.fn(),
      },
      accountingExport: { findFirst: jest.fn().mockResolvedValue(null) },
      legalEntity: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      purchaseOrderItem: {
        findMany: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn().mockResolvedValue(0),
      },
      supplierEInvoiceReceipt: { findFirst: jest.fn() },
      purchaseInvoice: {
        create: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn(),
        updateMany: jest.fn(),
      },
      site: {
        findFirst: jest.fn().mockResolvedValue({
          legal_entity: { country_iso: 'AT' },
        }),
        findMany: jest.fn().mockResolvedValue([{ legal_entity_id: 'le-1' }]),
      },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1' }) },
      tenantMember: { findFirst: jest.fn().mockResolvedValue({ id: 'm-1' }) },
      purchaseInvoiceLine: {
        count: jest.fn().mockResolvedValue(0),
        createMany: jest.fn(),
        deleteMany: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      purchaseOrder: { findFirst: jest.fn() },
    };

    mockRealtime = {
      emitEntityUpdated: jest.fn(),
    };

    mockTenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'user-1' }),
    };

    mockPayments = {
      record: jest.fn().mockResolvedValue(undefined),
      cancel: jest.fn().mockResolvedValue(undefined),
    };

    mockLifecycle = {
      post: jest.fn().mockResolvedValue({ success: true }),
      remove: jest.fn().mockResolvedValue({ success: true }),
      removeLine: jest.fn().mockResolvedValue({ success: true }),
      cancel: jest.fn().mockResolvedValue(undefined),
    };

    mockSiteContext = {
      getSiteId: jest.fn().mockResolvedValue('site-1'),
      tryGetSite: jest.fn().mockResolvedValue(null),
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PurchaseInvoiceService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: DashboardRealtimeService, useValue: mockRealtime },
        { provide: TenantContextService, useValue: mockTenantContext },
        { provide: PurchaseInvoiceLifecycleService, useValue: mockLifecycle },
        { provide: PurchaseInvoicePaymentService, useValue: mockPayments },
        { provide: SiteContextService, useValue: mockSiteContext },
      ],
    }).compile();

    service = module.get<PurchaseInvoiceService>(PurchaseInvoiceService);
  });

  describe('getUnbilledReceipts', () => {
    it('should return received items that have pending invoice quantity', async () => {
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-1',
          purchase_order_id: 'po-1',
          purchase_order: { order_number: 'PO-2026-0001' },
          catalog_item_id: 'ci-1',
          catalog_item: { name: 'Brake Pad', unit: 'l' },
          quantity_received: 10,
          quantity_invoiced: 2,
          unit_cost: 45,
          purchase_invoice_lines: [],
          receipt_lines: [],
        },
        {
          id: 'poi-2',
          purchase_order_id: 'po-1',
          purchase_order: { order_number: 'PO-2026-0001' },
          catalog_item_id: 'ci-2',
          catalog_item: { name: 'Oil Filter', unit: 'pcs' },
          quantity_received: 5,
          quantity_invoiced: 5, // Fully invoiced
          unit_cost: 15,
          purchase_invoice_lines: [],
          receipt_lines: [],
        },
      ]);

      const result = await service.getUnbilledReceipts('vendor-1');

      expect(result).toHaveLength(1);
      expect(result[0].purchaseOrderItemId).toBe('poi-1');
      expect(result[0].quantityPending).toBe(8);
      expect(result[0].purchaseOrderNumber).toBe('PO-2026-0001');
      expect(result[0].unit).toBe('l');
    });

    it('returns lastUnitCost null for a received line without purchase price (AUT-2327)', async () => {
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-3',
          purchase_order_id: 'po-1',
          purchase_order: { order_number: 'PO-2026-0001' },
          catalog_item_id: 'ci-3',
          catalog_item: { name: 'Oil', unit: 'l' },
          quantity_received: 3,
          quantity_invoiced: 0,
          unit_cost: null,
          purchase_invoice_lines: [],
          receipt_lines: [],
        },
      ]);

      const result = await service.getUnbilledReceipts('vendor-1');

      expect(result[0].lastUnitCost).toBeNull();
    });

    it('returns the deliveries and what other bills took (AUT-4880)', async () => {
      const receiptLine = (day: string, note: string | null, qty: string) => ({
        quantity: new Prisma.Decimal(qty),
        receipt: {
          id: `receipt-${day}`,
          delivery_note_number: note,
          received_on: new Date(`${day}T00:00:00.000Z`),
          createdAt: new Date(`${day}T08:00:00.000Z`),
        },
      });
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-4',
          purchase_order_id: 'po-1',
          purchase_order: { order_number: 'PO-2026-0001' },
          catalog_item_id: 'ci-4',
          catalog_item: { name: 'Oil', unit: 'l' },
          quantity_received: 10,
          quantity_invoiced: 7,
          unit_cost: 4,
          purchase_invoice_lines: [{ quantity: new Prisma.Decimal('4') }],
          receipt_lines: [
            receiptLine('2026-11-28', 'LS-1', '5.5'),
            receiptLine('2026-12-03', null, '4.5'),
          ],
        },
      ]);

      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: 'le-1',
      });

      const [row] = await service.getUnbilledReceipts('vendor-1', 'inv-1');

      expect(row).toMatchObject({
        quantityBilledElsewhere: 3,
        quantityPending: 7,
        deliveries: [
          {
            receivedOn: '2026-11-28',
            deliveryNoteNumber: 'LS-1',
            quantity: 5.5,
          },
          { receivedOn: '2026-12-03', deliveryNoteNumber: null, quantity: 4.5 },
        ],
      });
    });
  });

  describe('getUnbilledReceipts company (AUT-4592)', () => {
    const companyFilter = (id: string) => [
      { site_id: null },
      { site: { legal_entity_id: id } },
    ];
    const orderWhere = () =>
      mockPrisma.purchaseOrderItem.findMany.mock.calls[0][0].where
        .purchase_order;

    beforeEach(() => {
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([]);
      mockSiteContext.tryGetSite.mockResolvedValue({
        legal_entity_id: 'le-active',
      });
    });

    it('WHEN a saved bill is edited THEN its company wins over the parameter', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: 'le-bill',
      });

      await service.getUnbilledReceipts('vendor-1', 'inv-1', 'le-other');

      expect(orderWhere().OR).toEqual(companyFilter('le-bill'));
    });

    it('WHEN a saved bill has no company THEN no company filter applies', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: null,
      });

      await service.getUnbilledReceipts('vendor-1', 'inv-1');

      expect(orderWhere()).toEqual({ vendor_id: 'vendor-1' });
      // Without an e-invoice orders of every site stay on offer.
      expect(
        mockPrisma.purchaseOrderItem.findMany.mock.calls[0][0].where,
      ).not.toHaveProperty('AND');
    });

    it('WHEN a bill has an e-invoice THEN only its own lines and orders of the sites of the caller are offered (AUT-4302)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        legal_entity_id: 'le-bill',
        supplier_e_invoice_receipt_id: 'receipt-1',
      });

      await service.getUnbilledReceipts('vendor-1', 'inv-1');

      const { where } = mockPrisma.purchaseOrderItem.findMany.mock.calls[0][0];
      // An order without a site matches no list of sites.
      expect(where.AND).toEqual({
        OR: [
          { purchase_order: { site_id: { in: ['site-1'] } } },
          {
            purchase_invoice_lines: { some: { purchase_invoice_id: 'inv-1' } },
          },
        ],
      });
    });

    it('WHEN an order is given THEN its site decides, else the active site', async () => {
      mockPrisma.purchaseOrder.findFirst.mockResolvedValueOnce({
        site: { legal_entity_id: 'le-order' },
      });
      await service.getUnbilledReceipts('vendor-1', undefined, undefined, 'po');
      expect(orderWhere().OR).toEqual(companyFilter('le-order'));
      // An order of a site the user may not see decides nothing.
      expect(mockPrisma.purchaseOrder.findFirst.mock.calls[0][0].where).toEqual(
        { id: 'po', tenant_id: 'tenant-1', site_id: { in: ['site-1'] } },
      );

      mockPrisma.purchaseOrderItem.findMany.mockClear();
      mockPrisma.purchaseOrder.findFirst.mockResolvedValueOnce({ site: null });
      await service.getUnbilledReceipts('vendor-1', undefined, undefined, 'po');
      expect(orderWhere().OR).toEqual(companyFilter('le-active'));
    });
  });

  describe('assignLegalEntity line check (AUT-4592)', () => {
    const foreignLine = {
      purchase_order_item: {
        catalog_item: { name: 'Oil filter' },
        purchase_order: {
          order_number: 'PO-B',
          site: { legal_entity_id: 'le-b' },
        },
      },
    };
    const billWith = (status: PurchaseInvoiceStatus) => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        status,
        legal_entity: null,
      });
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-a',
        country_iso: 'AT',
      });
      mockPrisma.site.findMany.mockResolvedValue([{ legal_entity_id: 'le-a' }]);
      mockPrisma.purchaseInvoiceLine.findMany.mockResolvedValue([foreignLine]);
    };

    it('WHEN a draft has a line of another company THEN the company is refused', async () => {
      billWith(PurchaseInvoiceStatus.DRAFT);

      await expect(
        service.assignLegalEntity('inv-1', 'le-a'),
      ).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_RECEIPT_OF_OTHER_COMPANY' },
      });
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it.each([PurchaseInvoiceStatus.POSTED, PurchaseInvoiceStatus.PAID])(
      'WHEN a %s mixed bill has no company THEN it can still be assigned',
      async (status) => {
        billWith(status);
        jest.spyOn(service, 'findOne').mockImplementation(jest.fn());
        mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });

        await service.assignLegalEntity('inv-1', 'le-a');

        expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
          where: { id: 'inv-1', tenant_id: 'tenant-1' },
          data: { legal_entity_id: 'le-a' },
        });
      },
    );
  });

  it('AUT-4881: refuses the company when a line names a car of another one', async () => {
    mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
      status: PurchaseInvoiceStatus.POSTED,
      legal_entity: null,
    });
    mockPrisma.legalEntity.findFirst.mockResolvedValue({
      id: 'le-a',
      country_iso: 'AT',
    });
    mockPrisma.site.findMany.mockResolvedValue([{ legal_entity_id: 'le-a' }]);
    mockPrisma.purchaseInvoiceLine.count.mockResolvedValue(1);

    await expect(
      service.assignLegalEntity('inv-1', 'le-a'),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_INVOICE_VEHICLE_NOT_LINKABLE' },
    });
    expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
  });

  describe('create', () => {
    it('should throw BadRequestException if vendor is not found', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue(null);

      await expect(
        service.create({
          vendorId: 'vendor-unknown',
          vendorInvoiceNumber: 'INV-100',
          invoiceDate: '2026-09-01',
          dueDate: '2026-09-30',
          items: [],
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('AUT-2574: still books a bill for a vendor that is no longer active', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'vendor-1',
        is_active: false,
      });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-inactive',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      await service.create({
        vendorId: 'vendor-1',
        vendorInvoiceNumber: 'INV-102',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-30',
        items: [],
      });

      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledTimes(1);
    });

    it('AUT-2883: books a 19 % bill at a site of a German legal entity', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.site.findFirst.mockResolvedValue({
        legal_entity: { country_iso: 'DE' },
      });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-de',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      await service.create({
        vendorId: 'vendor-1',
        vendorInvoiceNumber: 'INV-DE-1',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-30',
        items: [
          { description: 'Teil', quantity: 1, unitPrice: 100, taxRate: 19 },
        ],
      });

      expect(mockPrisma.site.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'site-1', tenant_id: 'tenant-1' },
        }),
      );
      const data = mockPrisma.purchaseInvoice.create.mock.calls[0][0].data;
      expect(data.total_amount.toFixed(2)).toBe('119.00');
    });

    it('AUT-2883: rejects the Austrian 20 % at a German site and names the allowed rates', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.site.findFirst.mockResolvedValue({
        legal_entity: { country_iso: 'DE' },
      });

      await expect(
        service.create({
          vendorId: 'vendor-1',
          vendorInvoiceNumber: 'INV-DE-2',
          invoiceDate: '2026-09-01',
          dueDate: '2026-09-30',
          items: [
            { description: 'Teil', quantity: 1, unitPrice: 100, taxRate: 20 },
          ],
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED',
          rates: '19, 7, 0',
        },
      });
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('AUT-2883: reports the tax policy of the active site country', async () => {
      mockPrisma.site.findFirst.mockResolvedValue({
        legal_entity: { country_iso: 'DE' },
      });
      await expect(service.getTaxPolicy()).resolves.toEqual({
        country: 'DE',
        allowedRates: [19, 7, 0],
        defaultRate: 19,
      });
    });

    it('stores the Skonto snapshot sent with the bill and clears it without one (AUT-1537)', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });
      const base = {
        vendorId: 'vendor-1',
        vendorInvoiceNumber: 'INV-101',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-30',
        items: [],
      };

      await service.create({
        ...base,
        skontoDeadline: '2026-09-15',
        skontoPercent: 2,
      });
      await service.create({
        ...base,
        skontoDeadline: null,
        skontoPercent: null,
      });

      const [withSkonto, without] =
        mockPrisma.purchaseInvoice.create.mock.calls.map(
          (call: [{ data: Record<string, unknown> }]) => call[0].data,
        );
      expect(withSkonto.skonto_deadline).toEqual(
        new Date('2026-09-15T00:00:00.000Z'),
      );
      expect(withSkonto.skonto_percent).toBe(2);
      expect(without.skonto_deadline).toBeNull();
      expect(without.skonto_percent).toBeNull();
    });

    it('should create an invoice, increment PO items, and emit realtime event', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-1',
          quantity_received: 10,
          quantity_invoiced: 0,
          purchase_order: { vendor_id: 'vendor-1' },
        },
      ]);
      const createdInvoice = {
        id: 'inv-1',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      };
      mockPrisma.purchaseInvoice.create.mockResolvedValue(createdInvoice);

      const result = await service.create({
        vendorId: 'vendor-1',
        vendorInvoiceNumber: 'INV-100',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-30',
        items: [
          {
            purchaseOrderItemId: 'poi-1',
            description: 'Item 1',
            quantity: 5,
            unitPrice: 20,
          },
        ],
      });

      expect(result).toEqual(createdInvoice);
      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ created_by_user_id: 'user-1' }),
        }),
      );
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 'tenant-1' },
        data: { quantity_invoiced: { increment: 5 } },
      });
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('legal entity of a new bill (AUT-2882)', () => {
    const dto = {
      vendorId: 'vendor-1',
      vendorInvoiceNumber: 'MIETE-12',
      invoiceDate: '2026-11-01',
      dueDate: '2026-11-30',
      items: [{ description: 'Miete', quantity: 1, unitPrice: 100 }],
    };
    const storedEntity = () =>
      mockPrisma.purchaseInvoice.create.mock.calls[0][0].data.legal_entity_id;

    beforeEach(() => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([]);
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-1',
        lines: [],
      });
    });

    it('takes the legal entity of the active site', async () => {
      mockSiteContext.tryGetSite.mockResolvedValue({
        id: 'site-1',
        legal_entity_id: 'le-2',
      });
      await service.create(dto);
      expect(storedEntity()).toBe('le-2');
    });

    it('stores an explicit choice that belongs to the tenant, scoped by tenant_id', async () => {
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-3',
        country_iso: 'AT',
      });
      mockPrisma.site.findMany.mockResolvedValue([{ legal_entity_id: 'le-3' }]);
      await service.create({
        ...dto,
        legalEntityId: '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11',
      });
      expect(mockPrisma.legalEntity.findFirst).toHaveBeenCalledWith({
        where: {
          id: '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11',
          tenant_id: 'tenant-1',
        },
        select: { id: true, country_iso: true },
      });
      expect(storedEntity()).toBe('le-3');
    });

    it('rejects an explicit legal entity outside authorized sites (S8)', async () => {
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-unauthorized',
        country_iso: 'AT',
      });
      mockPrisma.site.findMany.mockResolvedValue([{ legal_entity_id: 'le-1' }]);
      await expect(
        service.create({
          ...dto,
          legalEntityId: '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11',
        }),
      ).rejects.toThrow(NotFoundException);
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('rejects an explicit legal entity in another country than the active site (AT site, DE entity)', async () => {
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: 'le-de',
        country_iso: 'DE',
      });
      mockPrisma.site.findMany.mockResolvedValue([
        { legal_entity_id: 'le-de' },
      ]);
      await expect(
        service.create({
          ...dto,
          legalEntityId: '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('rejects a legal entity of another tenant', async () => {
      mockPrisma.legalEntity.findFirst.mockResolvedValue(null);
      await expect(
        service.create({
          ...dto,
          legalEntityId: '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('falls back to the only legal entity of the tenant without an active site', async () => {
      mockPrisma.legalEntity.findMany.mockResolvedValue([{ id: 'le-1' }]);
      await service.create(dto);
      expect(storedEntity()).toBe('le-1');
    });

    it('counts only active legal entities for the only-entity fallback', async () => {
      mockPrisma.legalEntity.findMany.mockResolvedValue([{ id: 'le-1' }]);
      await service.create(dto);
      expect(mockPrisma.legalEntity.findMany.mock.calls[0][0].where).toEqual({
        tenant_id: 'tenant-1',
        is_active: true,
      });
      expect(storedEntity()).toBe('le-1');
    });

    it('stays unassigned with several entities and no active site', async () => {
      mockPrisma.legalEntity.findMany.mockResolvedValue([
        { id: 'le-1' },
        { id: 'le-2' },
      ]);
      await service.create(dto);
      expect(storedEntity()).toBeNull();
    });
  });

  describe('assignLegalEntity (AUT-2882)', () => {
    const ENTITY = '6f1c1d1e-2b1a-4c7e-9a43-0d6c2f8a1b11';
    beforeEach(() => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        status: PurchaseInvoiceStatus.POSTED,
      });
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: ENTITY,
        country_iso: 'AT',
      });
      mockPrisma.site.findMany.mockResolvedValue([{ legal_entity_id: ENTITY }]);
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      service.findOne = jest.fn().mockResolvedValue({ id: 'inv-1' });
    });

    it('sets the entity of a posted bill, scoped to the tenant', async () => {
      await service.assignLegalEntity('inv-1', ENTITY);
      expect(mockPrisma.purchaseInvoice.updateMany).toHaveBeenCalledWith({
        where: { id: 'inv-1', tenant_id: 'tenant-1' },
        data: { legal_entity_id: ENTITY },
      });
      expect(
        mockPrisma.accountingExport.findFirst.mock.calls[0][0].where.tenant_id,
      ).toBe('tenant-1');
    });

    it('rejects an unknown bill, a cancelled bill and an entity of another tenant', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce(null);
      await expect(service.assignLegalEntity('x', ENTITY)).rejects.toThrow(
        NotFoundException,
      );

      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        status: PurchaseInvoiceStatus.CANCELLED,
      });
      await expect(service.assignLegalEntity('x', ENTITY)).rejects.toThrow(
        BadRequestException,
      );

      mockPrisma.legalEntity.findFirst.mockResolvedValueOnce(null);
      await expect(service.assignLegalEntity('x', ENTITY)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it('refuses an entity of another country than the one the bill was checked for', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        status: PurchaseInvoiceStatus.POSTED,
        legal_entity: { country_iso: 'AT' },
      });
      mockPrisma.legalEntity.findFirst.mockResolvedValue({
        id: ENTITY,
        country_iso: 'DE',
      });
      await expect(service.assignLegalEntity('inv-1', ENTITY)).rejects.toThrow(
        BadRequestException,
      );
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });

    it('refuses a bill that is already part of an export run', async () => {
      mockPrisma.accountingExport.findFirst.mockResolvedValue({ id: 'run-1' });
      await expect(service.assignLegalEntity('inv-1', ENTITY)).rejects.toThrow(
        ConflictException,
      );
      expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('should throw BadRequestException if invoice is no longer in DRAFT status', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-1',
      });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 0 });

      await expect(
        service.update('inv-1', {
          vendorId: 'vendor-1',
          vendorInvoiceNumber: 'INV-100',
          invoiceDate: '2026-09-01',
          dueDate: '2026-09-30',
          items: [],
        }),
      ).rejects.toThrow('Invoice not found or no longer in DRAFT status');
    });

    it('refuses to edit a draft whose legal entity is in another country than the active site', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst
        .mockResolvedValueOnce({ id: 'inv-1' })
        .mockResolvedValueOnce({
          id: 'inv-1',
          lines: [],
          legal_entity: { country_iso: 'DE' },
        });

      await expect(
        service.update('inv-1', {
          vendorId: 'vendor-1',
          vendorInvoiceNumber: 'INV-100',
          invoiceDate: '2026-09-01',
          dueDate: '2026-09-30',
          items: [],
        }),
      ).rejects.toThrow('Switch to a site of the legal entity');
      expect(mockPrisma.purchaseInvoiceLine.deleteMany).not.toHaveBeenCalled();
    });

    it('should rollback previous PO quantities, validate new, update lines and reapply', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst
        .mockResolvedValueOnce({ id: 'inv-1' })
        .mockResolvedValueOnce({
          id: 'inv-1',
          lines: [{ purchase_order_item_id: 'poi-old', quantity: 3 }],
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'inv-1',
          total_amount: 120,
          lines: [],
        });

      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-new',
          quantity_received: 10,
          quantity_invoiced: 0,
          purchase_order: { vendor_id: 'vendor-1' },
        },
      ]);

      const result = await service.update('inv-1', {
        vendorId: 'vendor-1',
        vendorInvoiceNumber: 'INV-101',
        invoiceDate: '2026-09-01',
        dueDate: '2026-09-30',
        items: [
          {
            purchaseOrderItemId: 'poi-new',
            description: 'New Line',
            quantity: 4,
            unitPrice: 25,
          },
        ],
      });

      expect(result.id).toBe('inv-1');
      // Old and new items are locked together, sorted, before the first change (AUT-4880).
      const { calls, invocationCallOrder } = mockPrisma.$queryRaw.mock;
      expect(calls).toHaveLength(1);
      const ids = calls[0].at(-2);
      expect(ids.values).toEqual(['poi-new', 'poi-old']);
      expect(invocationCallOrder[0]).toBeLessThan(
        mockPrisma.purchaseOrderItem.updateMany.mock.invocationCallOrder[0],
      );
      // Verify rollback of old item
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-old', tenant_id: 'tenant-1' },
        data: { quantity_invoiced: { decrement: 3 } },
      });
      // Verify increment of new item
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-new', tenant_id: 'tenant-1' },
        data: { quantity_invoiced: { increment: 4 } },
      });
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
    });
  });

  describe('AUT-3274: cost type of a bill line', () => {
    const head = {
      vendorId: 'vendor-1',
      vendorInvoiceNumber: 'MIETE-3274',
      invoiceDate: '2026-09-01',
      dueDate: '2026-09-30',
    };
    const rent = { description: 'Miete', quantity: 1, unitPrice: 900 };

    beforeEach(() => {
      mockPrisma.vendor.findFirst.mockResolvedValue({
        id: 'vendor-1',
        default_cost_type: 'RENT',
      });
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-1',
          quantity_received: 10,
          quantity_invoiced: 0,
          purchase_order: { vendor_id: 'vendor-1' },
        },
      ]);
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-1',
        lines: [],
      });
    });

    it('presets the supplier default, keeps an explicit choice and books order lines as parts', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await service.create({
        ...head,
        items: [
          rent,
          { ...rent, description: 'Strom', costType: 'ENERGY' },
          { ...rent, description: 'Ohne', costType: null },
          {
            ...rent,
            purchaseOrderItemId: 'poi-1',
            description: 'Teil',
            costType: 'RENT',
          },
        ],
      });

      expect(mockPrisma.vendor.findFirst).toHaveBeenCalledWith({
        where: { id: 'vendor-1', tenant_id: 'tenant-1' },
      });
      const lines =
        mockPrisma.purchaseInvoice.create.mock.calls[0][0].data.lines.create;
      expect(
        lines.map((line: { cost_type?: string }) => line.cost_type),
      ).toEqual(['RENT', 'ENERGY', undefined, 'PARTS']);
    });

    async function updateDraftOfVendor(storedVendorId: string) {
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst
        .mockResolvedValueOnce({ id: 'inv-1' })
        .mockResolvedValueOnce({
          id: 'inv-1',
          vendor_id: storedVendorId,
          lines: [
            {
              purchase_order_item_id: null,
              description: 'Miete',
              quantity: 1,
              export_tax_rate: null,
              cost_type: null,
            },
          ],
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'inv-1', lines: [] });

      await service.update('inv-1', { ...head, items: [rent] });

      return mockPrisma.purchaseInvoiceLine.createMany.mock.calls[0][0].data[0];
    }

    it('keeps a stored "no cost type" when an update omits the field', async () => {
      expect((await updateDraftOfVendor('vendor-1')).cost_type).toBeUndefined();
    });

    it('takes the new supplier default when the supplier changes', async () => {
      expect((await updateDraftOfVendor('vendor-old')).cost_type).toBe('RENT');
    });
  });

  it('AUT-2885: an update that omits exportTaxRate saves the stored 7 % on the replaced line', async () => {
    mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
    mockPrisma.site.findFirst.mockResolvedValue({
      legal_entity: { country_iso: 'DE' },
    });
    mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.purchaseInvoice.findFirst
      .mockResolvedValueOnce({ id: 'inv-1' })
      .mockResolvedValueOnce({
        id: 'inv-1',
        lines: [
          {
            purchase_order_item_id: null,
            description: 'EU part',
            quantity: 1,
            export_tax_rate: 7,
          },
        ],
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'inv-1', lines: [] });

    await service.update('inv-1', {
      vendorId: 'vendor-1',
      vendorInvoiceNumber: 'INV-103',
      invoiceDate: '2026-09-01',
      dueDate: '2026-09-30',
      items: [
        {
          description: 'EU part',
          quantity: 2,
          unitPrice: 10,
          taxRate: 0,
          taxCode: 'INTRA_COMMUNITY',
        },
      ],
    });

    expect(mockPrisma.purchaseInvoiceLine.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          purchase_invoice_id: 'inv-1',
          export_tax_rate: 7,
        }),
      ],
    });
  });

  describe('duplicate vendor bill number (AUT-1524)', () => {
    const dto = {
      vendorId: 'vendor-1',
      vendorInvoiceNumber: ' uia-er 03 ',
      invoiceDate: '2026-09-01',
      dueDate: '2026-09-30',
      items: [],
    };

    it('create rejects a normalized duplicate of the same vendor with 409 and code, scoped to the tenant', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-9',
        vendor_invoice_number: 'UIA-ER 03',
      });

      const error = await service.create(dto).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'PURCHASE_INVOICE_DUPLICATE_NUMBER',
      });
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            vendor_id: 'vendor-1',
            vendor_invoice_number_normalized: 'uia-er03',
            status: { not: PurchaseInvoiceStatus.CANCELLED },
            reversals: {
              none: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
            },
          },
        }),
      );
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('create stores the normalized number and allows it when no bill of this vendor matches', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-2' });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        lines: [],
      });

      await expect(
        service.create({ ...dto, vendorId: 'vendor-2' }),
      ).resolves.toMatchObject({ id: 'inv-2' });
      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            vendor_invoice_number_normalized: 'uia-er03',
          }),
        }),
      );
    });

    it('create takes the tenant and vendor lock before it looks for the number (AUT-3253)', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({ id: 'inv-9' });

      await expect(service.create(dto)).rejects.toBeInstanceOf(
        ConflictException,
      );

      const [sql, key] = mockPrisma.$executeRaw.mock.calls[0];
      expect(sql.join('')).toContain('pg_advisory_xact_lock');
      expect(key).toBe('purchase_invoice_number:tenant-1:vendor-1');
      expect(mockPrisma.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrisma.purchaseInvoice.findFirst.mock.invocationCallOrder[0],
      );
    });

    it('update excludes the edited bill itself and rejects a duplicate of another bill', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.purchaseInvoice.findFirst
        .mockResolvedValueOnce({ id: 'inv-1' })
        .mockResolvedValueOnce({ id: 'inv-1', lines: [] })
        .mockResolvedValueOnce({
          id: 'inv-9',
          vendor_invoice_number: 'UIA-ER 03',
        });

      await expect(service.update('inv-1', dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            vendor_id: 'vendor-1',
            vendor_invoice_number_normalized: 'uia-er03',
            status: { not: PurchaseInvoiceStatus.CANCELLED },
            reversals: {
              none: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
            },
            id: { not: 'inv-1' },
          },
        }),
      );
    });

    it('checkDuplicate returns the existing bill, or null when none matches or the number is blank', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-9',
        vendor_invoice_number: 'UIA-ER-03',
      });
      await expect(
        service.checkDuplicate('vendor-1', 'uia-er-03'),
      ).resolves.toEqual({
        duplicate: { id: 'inv-9', vendorInvoiceNumber: 'UIA-ER-03' },
        similar: null,
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce(null);
      await expect(
        service.checkDuplicate('vendor-1', 'OTHER'),
      ).resolves.toEqual({ duplicate: null, similar: null });
      await expect(service.checkDuplicate('vendor-1', '  ')).resolves.toEqual({
        duplicate: null,
        similar: null,
      });
    });
  });

  describe('unusable bills (AUT-1542)', () => {
    const valid = {
      vendorId: 'vendor-1',
      vendorInvoiceNumber: 'INV-1',
      invoiceDate: '2026-09-01',
      dueDate: '2026-09-30',
      items: [{ description: 'Oil filter', quantity: 1, unitPrice: 10 }],
    };
    const cases: Array<[string, Partial<typeof valid>, string]> = [
      [
        'a blank bill number',
        { vendorInvoiceNumber: '   ' },
        'PURCHASE_INVOICE_NUMBER_REQUIRED',
      ],
      [
        'a blank line description',
        { items: [{ description: '  ', quantity: 1, unitPrice: 1 }] },
        'PURCHASE_INVOICE_LINE_DESCRIPTION_REQUIRED',
      ],
      [
        'a due date before the bill date',
        { invoiceDate: '2026-12-06', dueDate: '2025-01-01' },
        'PURCHASE_INVOICE_DUE_BEFORE_INVOICE_DATE',
      ],
      [
        'a negative unit price',
        { items: [{ description: 'x', quantity: 1, unitPrice: -500 }] },
        'PURCHASE_INVOICE_UNIT_PRICE_NEGATIVE',
      ],
    ];

    it.each(cases)(
      'create rejects %s with 400 and code, writing nothing',
      async (_name, patch, code) => {
        const error = await service
          .create({ ...valid, ...patch })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code,
        });
        expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
      },
    );

    it.each(cases)(
      'update rejects %s with 400 and code, writing nothing',
      async (_name, patch, code) => {
        const error = await service
          .update('inv-1', { ...valid, ...patch })
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code,
        });
        expect(mockPrisma.purchaseInvoice.updateMany).not.toHaveBeenCalled();
      },
    );

    it('accepts a due date equal to the bill date and a free (0) unit price', async () => {
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-1',
        lines: [],
      });

      await service.create({
        ...valid,
        dueDate: valid.invoiceDate,
        items: [
          { description: 'Free sample', quantity: 1, unitPrice: 0 },
          { description: 'Oil', quantity: 1, unitPrice: 10 },
        ],
      });

      expect(mockPrisma.purchaseInvoice.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ tenant_id: 'tenant-1' }),
        }),
      );
    });

    it('trims number and description in the DTO before validation', () => {
      const dto = plainToInstance(CreatePurchaseInvoiceDto, {
        ...valid,
        vendorInvoiceNumber: '  INV-1 ',
        items: [{ description: '  Oil filter ', quantity: 1, unitPrice: 1 }],
      });
      expect(dto.vendorInvoiceNumber).toBe('INV-1');
      expect(dto.items[0].description).toBe('Oil filter');
    });
  });

  describe('findAll', () => {
    it('should throw BadRequestException on invalid sortBy parameter', async () => {
      await expect(
        service.findAll(undefined, undefined, 1, 25, 'invalid_column'),
      ).rejects.toThrow(BadRequestException);
    });

    it('WHEN sorted by Skonto deadline THEN every group is counted and read with the tenant scope', async () => {
      mockPrisma.purchaseInvoice.findMany.mockClear();
      mockPrisma.purchaseInvoice.count.mockClear();
      mockPrisma.purchaseInvoice.findMany.mockResolvedValue([]);
      mockPrisma.purchaseInvoice.count.mockResolvedValue(1);

      const result = await service.findAll(
        undefined,
        PurchaseInvoiceStatus.POSTED,
        1,
        25,
        'skonto_deadline',
        'asc',
      );

      expect(result.meta.total).toBe(3);
      const calls = [
        ...mockPrisma.purchaseInvoice.count.mock.calls,
        ...mockPrisma.purchaseInvoice.findMany.mock.calls,
      ];
      expect(calls).toHaveLength(6);
      for (const [args] of calls) {
        expect(args).toMatchObject({
          where: {
            AND: [
              {
                AND: [
                  { tenant_id: expect.any(String) },
                  {
                    OR: [
                      { legal_entity_id: { in: ['le-1'] } },
                      { legal_entity_id: null },
                    ],
                  },
                ],
              },
              {},
            ],
          },
        });
      }
    });

    it('should paginate and sort correctly', async () => {
      mockPrisma.purchaseInvoice.findMany.mockResolvedValue([
        { id: 'inv-1', total_amount: '10.00', payments: [], lines: [] },
      ]);
      mockPrisma.purchaseInvoice.count.mockResolvedValue(1);

      const result = await service.findAll(
        'vendor-1',
        PurchaseInvoiceStatus.DRAFT,
        1,
        25,
        'due_date',
        'desc',
      );

      expect(result.data).toHaveLength(1);
      expect(result.meta).toEqual({
        total: 1,
        page: 1,
        pageSize: 25,
        pageCount: 1,
      });
    });
  });

  describe('findAll search', () => {
    it('WHEN a search is sent THEN the tenant-scoped where carries the search clause for rows and count', async () => {
      mockPrisma.purchaseInvoice.findMany.mockResolvedValue([]);
      mockPrisma.purchaseInvoice.count.mockResolvedValue(0);

      await service.findAll(
        undefined,
        undefined,
        1,
        25,
        'due_date',
        'asc',
        'Volkswagen',
      );

      const where = {
        AND: [
          {
            tenant_id: expect.any(String),
            AND: [
              {
                OR: expect.arrayContaining([
                  {
                    vendor: {
                      name: { contains: 'Volkswagen', mode: 'insensitive' },
                    },
                  },
                ]),
              },
            ],
          },
          {
            OR: [
              { legal_entity_id: { in: ['le-1'] } },
              { legal_entity_id: null },
            ],
          },
        ],
      };
      expect(mockPrisma.purchaseInvoice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where }),
      );
      expect(mockPrisma.purchaseInvoice.count).toHaveBeenCalledWith({ where });
    });
  });

  describe('summary (AUT-1531)', () => {
    it('WHEN the summary is read THEN only posted bills of the tenant are aggregated', async () => {
      mockPrisma.purchaseInvoice.findMany.mockResolvedValue([
        {
          total_amount: '100.00',
          due_date: new Date('2000-01-01T00:00:00Z'),
          // "Now" is the service's own clock, so today's deadline counts on every day.
          skonto_deadline: new Date(`${viennaIsoDay(new Date())}T00:00:00Z`),
          payments: [{ amount: '40.00', discount_amount: '0' }],
        },
      ]);

      const result = await service.summary({ vendorId: 'v-1' });

      expect(mockPrisma.purchaseInvoice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            AND: [
              {
                tenant_id: 'tenant-1',
                vendor_id: 'v-1',
                status: 'POSTED',
                reverses_invoice_id: null,
                reversals: {
                  none: { status: { not: PurchaseInvoiceStatus.CANCELLED } },
                },
              },
              {
                OR: [
                  { legal_entity_id: { in: ['le-1'] } },
                  { legal_entity_id: null },
                ],
              },
            ],
          },
        }),
      );
      expect(result.open).toEqual({ count: 1, amount: '60.00' });
      expect(result.overdue).toEqual({ count: 1, amount: '60.00' });
      expect(result.due_soon).toEqual({ count: 0, amount: '0.00' });
      expect(result.skonto).toEqual({ count: 1, amount: '60.00' });
    });

    it('WHEN the due filter of the list is invalid THEN findAll rejects it', async () => {
      await expect(
        service.findAll(
          undefined,
          undefined,
          1,
          25,
          'due_date',
          'asc',
          undefined,
          'later' as never,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('findOne', () => {
    it('should throw NotFoundException if invoice not found', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);

      await expect(service.findOne('inv-missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should return invoice when found', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        total_amount: '10.00',
        lines: [],
        payments: [],
        reversals: [],
        holds: [],
        vendorCreditNotes: [],
      });

      const result = await service.findOne('inv-1');
      expect(result).toMatchObject({
        id: 'inv-1',
        paid_amount: '0.00',
        open_amount: '10.00',
      });
    });
  });

  describe('lifecycle delegation', () => {
    it('post should delegate to lifecycle service and emit realtime', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.POSTED,
      } as any);

      const result = await service.post('inv-1');
      expect(mockLifecycle.post).toHaveBeenCalledWith(
        'tenant-1',
        'inv-1',
        false,
        undefined,
        false,
        'user-1',
        expect.any(Date),
        undefined,
        ['le-1'],
      );
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result.id).toBe('inv-1');
    });

    it('post forwards the total-difference acknowledgement to the lifecycle service', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({ id: 'inv-1' } as any);

      await service.post('inv-1', { acknowledgeTotalDifference: true });
      expect(mockLifecycle.post).toHaveBeenCalledWith(
        'tenant-1',
        'inv-1',
        true,
        undefined,
        false,
        'user-1',
        expect.any(Date),
        undefined,
        ['le-1'],
      );
    });

    it('pay should delegate to the payment service with the acting user and emit realtime', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.PAID,
      } as any);

      const result = await service.pay('inv-1', { amount: 5 });
      expect(mockPayments.record).toHaveBeenCalledWith(
        'tenant-1',
        'user-1',
        'inv-1',
        { amount: 5 },
        false,
        undefined,
        ['le-1'],
      );
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result.id).toBe('inv-1');
    });

    it.each([
      ['ADMIN', true],
      ['OWNER', true],
      ['ACCOUNTING', false],
    ])(
      'pay passes the Skonto override right of %s (%s)',
      async (role, expected) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'user-1',
          role,
        });
        jest
          .spyOn(service, 'findOne')
          .mockResolvedValue({ id: 'inv-1' } as any);

        await service.pay('inv-1', { amount: 5, discountAmount: 1 });

        expect(mockPayments.record).toHaveBeenCalledWith(
          'tenant-1',
          'user-1',
          'inv-1',
          { amount: 5, discountAmount: 1 },
          expected,
          undefined,
          ['le-1'],
        );
      },
    );

    it('cancelPayment should delegate with reason and emit realtime', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.POSTED,
      } as any);

      const result = await service.cancelPayment(
        'inv-1',
        'pay-1',
        'Fehlbuchung',
      );
      expect(mockPayments.cancel).toHaveBeenCalledWith(
        'tenant-1',
        'user-1',
        'inv-1',
        'pay-1',
        'Fehlbuchung',
        undefined,
        undefined,
        ['le-1'],
      );
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result.id).toBe('inv-1');
    });

    it('cancel should delegate with user and reason and emit realtime (AUT-1539)', async () => {
      jest.spyOn(service, 'findOne').mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.CANCELLED,
      } as any);

      const result = await service.cancel('inv-1', 'Zahlendreher');
      expect(mockLifecycle.cancel).toHaveBeenCalledWith(
        'tenant-1',
        'user-1',
        'inv-1',
        'Zahlendreher',
        undefined,
        ['le-1'],
      );
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result.status).toBe(PurchaseInvoiceStatus.CANCELLED);
    });

    it('copyAsDraft creates a draft with head and lines of a cancelled bill (AUT-1539)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-1',
        vendor_id: 'vendor-1',
        vendor_invoice_number: 'ER-17',
        status: PurchaseInvoiceStatus.CANCELLED,
        reversals: [],
        invoice_date: new Date('2026-10-01T00:00:00.000Z'),
        due_date: new Date('2026-10-31T00:00:00.000Z'),
        document_total: '120.00',
        skonto_deadline: new Date('2027-01-03T00:00:00.000Z'),
        skonto_percent: new Prisma.Decimal('3.00'),
        lines: [
          {
            purchase_order_item_id: 'poi-1',
            description: 'Bremsbelag',
            quantity: '2.00',
            unit_price: '50.00',
            tax_rate: '20.00',
          },
          {
            purchase_order_item_id: null,
            description: 'Fracht',
            quantity: '1.00',
            unit_price: '9.90',
            tax_rate: '20.00',
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseOrderItem.findMany.mockResolvedValue([
        {
          id: 'poi-1',
          quantity_received: 5,
          quantity_invoiced: 0,
          purchase_order: { vendor_id: 'vendor-1' },
        },
      ]);
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      const result = await service.copyAsDraft('inv-1');

      expect(result.id).toBe('inv-2');
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          where: {
            id: 'inv-1',
            tenant_id: 'tenant-1',
            OR: [
              { legal_entity_id: { in: ['le-1'] } },
              { legal_entity_id: null },
            ],
          },
        }),
      );
      const data = mockPrisma.purchaseInvoice.create.mock.calls[0][0].data;
      expect(data).toMatchObject({
        tenant_id: 'tenant-1',
        vendor_id: 'vendor-1',
        vendor_invoice_number: 'ER-17',
        status: PurchaseInvoiceStatus.DRAFT,
        document_total: 120,
        skonto_deadline: new Date('2027-01-03T00:00:00.000Z'),
        skonto_percent: 3,
      });
      expect(data.lines.create).toHaveLength(2);
      expect(mockPrisma.purchaseOrderItem.updateMany).toHaveBeenCalledWith({
        where: { id: 'poi-1', tenant_id: 'tenant-1' },
        data: { quantity_invoiced: { increment: 2 } },
      });
    });

    it('copyAsDraft copies a cancelled bill with a mistyped year, so the draft can be corrected (AUT-3267)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-1',
        vendor_id: 'vendor-1',
        vendor_invoice_number: 'ER-2206',
        status: PurchaseInvoiceStatus.CANCELLED,
        reversals: [],
        invoice_date: new Date('2206-06-01T00:00:00.000Z'),
        due_date: new Date('2206-06-30T00:00:00.000Z'),
        document_total: null,
        lines: [
          {
            purchase_order_item_id: null,
            description: 'Fracht',
            quantity: '1.00',
            unit_price: '10.00',
            tax_rate: '20.00',
            tax_code: 'DOMESTIC',
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      await service.copyAsDraft('inv-1');

      expect(
        mockPrisma.purchaseInvoice.create.mock.calls[0][0].data.invoice_date,
      ).toEqual(new Date('2206-06-01T00:00:00.000Z'));
    });

    it('copyAsDraft keeps the tax code of an intra-community bill (AUT-2570)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-1',
        vendor_id: 'vendor-1',
        vendor_invoice_number: 'ER-IG',
        status: PurchaseInvoiceStatus.CANCELLED,
        reversals: [],
        invoice_date: new Date('2026-10-01T00:00:00.000Z'),
        due_date: new Date('2026-10-31T00:00:00.000Z'),
        document_total: null,
        lines: [
          {
            purchase_order_item_id: null,
            description: 'EU',
            quantity: '1.00',
            unit_price: '100.00',
            tax_rate: '0.00',
            tax_code: 'INTRA_COMMUNITY',
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      await service.copyAsDraft('inv-1');

      const data = mockPrisma.purchaseInvoice.create.mock.calls[0][0].data;
      expect(data.lines.create[0]).toMatchObject({
        tax_code: 'INTRA_COMMUNITY',
        tax_rate: 0,
      });
      expect(Number(data.total_amount)).toBe(100);
    });

    it('copyAsDraft re-enters a bill reversed by a counter-entry, dated in the open month (AUT-2878)', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValueOnce({
        id: 'inv-1',
        vendor_id: 'vendor-1',
        vendor_invoice_number: 'ER-17',
        status: PurchaseInvoiceStatus.POSTED,
        reversals: [{ invoice_date: new Date('2026-12-01T00:00:00.000Z') }],
        invoice_date: new Date('2026-11-10T00:00:00.000Z'),
        due_date: new Date('2026-11-20T00:00:00.000Z'),
        document_total: null,
        lines: [
          {
            purchase_order_item_id: null,
            description: 'Filter',
            quantity: '1.00',
            unit_price: '10.00',
            tax_rate: '20.00',
            tax_code: 'DOMESTIC',
          },
        ],
      });
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      mockPrisma.vendor.findFirst.mockResolvedValue({ id: 'vendor-1' });
      mockPrisma.purchaseInvoice.create.mockResolvedValue({
        id: 'inv-2',
        status: PurchaseInvoiceStatus.DRAFT,
        lines: [],
      });

      await service.copyAsDraft('inv-1');

      const data = mockPrisma.purchaseInvoice.create.mock.calls[0][0].data;
      expect(data.invoice_date).toEqual(new Date('2026-12-01T00:00:00.000Z'));
      expect(data.due_date).toEqual(new Date('2026-12-01T00:00:00.000Z'));
      expect(data.vendor_invoice_number).toBe('ER-17');
    });

    it('copyAsDraft rejects a bill that is not cancelled', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: PurchaseInvoiceStatus.POSTED,
        reversals: [],
        lines: [],
      });

      await expect(service.copyAsDraft('inv-1')).rejects.toMatchObject({
        response: { code: 'PURCHASE_INVOICE_NOT_COPYABLE' },
      });
      expect(mockPrisma.purchaseInvoice.create).not.toHaveBeenCalled();
    });

    it('copyAsDraft is tenant-scoped: foreign bill is a 404', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      await expect(service.copyAsDraft('foreign')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('duplicate check ignores cancelled bills so the corrected number can be entered again', async () => {
      mockPrisma.purchaseInvoice.findFirst.mockResolvedValue(null);
      await service.checkDuplicate('vendor-1', 'ER-17');
      expect(mockPrisma.purchaseInvoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: { not: PurchaseInvoiceStatus.CANCELLED },
          }),
        }),
      );
    });

    it('remove should delegate to lifecycle service and emit realtime', async () => {
      const result = await service.remove('inv-1');
      expect(mockLifecycle.remove).toHaveBeenCalledWith('tenant-1', 'inv-1', [
        'le-1',
      ]);
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });

    it('removeLine should delegate to lifecycle service and emit realtime', async () => {
      const result = await service.removeLine('inv-1', 'line-1');
      expect(mockLifecycle.removeLine).toHaveBeenCalledWith(
        'tenant-1',
        'inv-1',
        'line-1',
        undefined,
        ['le-1'],
      );
      // One event per mutation comes from the Prisma realtime extension (AUT-2508): the service emits none itself.
      expect(mockRealtime.emitEntityUpdated).not.toHaveBeenCalled();
      expect(result).toEqual({ success: true });
    });
  });
});
