import { EInvoiceIssuanceService } from '../e-invoice/e-invoice-issuance.service.js';
import { ordinaryEInvoiceIssuance } from '../e-invoice/e-invoice-issuance.spec.support.js';
import { INVOICE_ITEM_LINE_ORDER } from './helpers/document-line-order.js';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DiscountType,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { SiteContextService as AuthorizedSiteContextService } from '../site/site-context.service.js';
import { FinanceService } from '../finance/finance.service.js';
import { StockMoveService } from '../inventory/stock-move.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { InvoiceReadScopeService } from './invoice-read-scope.service.js';
import { SalesService } from './sales.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { InvoiceFinalizationService } from './invoice-finalization.service.js';
import { AuditService } from '../audit/audit.service.js';
import { InvoiceSnapshotCommitService } from '../invoices/invoice-snapshot-commit.service.js';
import {
  invoiceNumberTableMocks,
  UNRESTRICTED_SELLER,
} from '../finance/legal-entity-finance-settings.spec.support.js';

describe('SalesService', () => {
  let service: SalesService;

  const tx = {
    ...invoiceNumberTableMocks(),
    financeSettings: { updateMany: jest.fn() },
    invoiceSequence: {
      upsert: jest.fn().mockResolvedValue({ current: 1 }),
    },
    inventoryStock: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    inventoryTransaction: {
      createMany: jest.fn(),
    },
    invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: {
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
    },
    invoiceItem: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    salesOrder: {
      findFirst: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    salesOrderItem: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
    salesOrderItemReservation: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    salesOrderItemPick: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
    },
  };

  // The transaction client reads like the root client and writes to `tx`.
  async function runTransaction(
    callback: (client: unknown) => unknown,
  ): Promise<unknown> {
    return callback({
      ...mockPrisma,
      ...tx,
      financeSettings: {
        ...mockPrisma.financeSettings,
        ...tx.financeSettings,
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'locked' }]),
    });
  }

  const mockPrisma = {
    invoiceDownPayment: { findMany: jest.fn().mockResolvedValue([]) },
    invoice: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
    },
    customer: {
      findFirst: jest.fn(),
    },
    legalEntity: {
      findFirst: jest.fn().mockResolvedValue(UNRESTRICTED_SELLER),
    },
    site: {
      findFirst: jest.fn(),
    },
    catalogItem: {
      findMany: jest.fn(),
    },
    financeSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: jest.fn().mockResolvedValue([]) },
    workshopTaskLineItem: {
      findMany: jest.fn(),
    },
    $transaction: jest.fn(
      (callback: (client: unknown) => unknown): Promise<unknown> =>
        runTransaction(callback),
    ),
  };

  /** The draft as read before and, under the row lock, inside the save transaction. */
  const mockDraft = (draft: Record<string, unknown>) => {
    mockPrisma.invoice.findFirst.mockResolvedValue(draft);
    tx.invoice.findFirst
      .mockReset()
      .mockResolvedValueOnce(draft)
      .mockResolvedValue({ id: draft.id, items: [] });
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SalesService,
        { provide: PrismaService, useValue: mockPrisma },
        {
          provide: FinanceService,
          useValue: { validateTransactionDate: jest.fn() },
        },
        {
          provide: TenantContextService,
          useValue: { getTenantId: jest.fn().mockResolvedValue('tenant-1') },
        },
        {
          provide: AtpService,
          useValue: {
            calculateAtp: jest.fn(),
            deductOnHandForSale: jest.fn(),
          },
        },
        {
          provide: SiteContextService,
          useValue: { getSiteId: jest.fn().mockResolvedValue('site-1') },
        },
        {
          provide: AuthorizedSiteContextService,
          useValue: {
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
        {
          provide: InvoiceReadScopeService,
          useValue: {
            siteWhere: jest
              .fn()
              .mockResolvedValue({ site_id: { in: ['site-1'] } }),
          },
        },
        InvoiceFinalizationService,
        {
          provide: AuditService,
          useValue: { recordTenantMutation: jest.fn() },
        },
        { provide: StockMoveService, useValue: { moveWithinSite: jest.fn() } },
        {
          provide: InventoryValuationService,
          useValue: {
            lockForCostDecision: jest.fn().mockResolvedValue(undefined),
            prepareAndLockBatch: jest.fn().mockResolvedValue({
              stampedCostBasisByIndex: [],
              commit: jest.fn().mockResolvedValue(undefined),
            }),
          },
        },
        {
          provide: EInvoiceIssuanceService,
          useValue: ordinaryEInvoiceIssuance(),
        },
        {
          provide: InvoiceSnapshotCommitService,
          useValue: {
            prepareV2Snapshot: jest.fn().mockResolvedValue({
              snapshot: { schema_version: 2 },
              ownership: { siteId: 'site-1', legalEntityId: 'le-1' },
              dueDate: new Date(),
              supplyFrom: new Date(),
              supplyTo: new Date(),
            }),
            persistV2Snapshot: jest.fn().mockResolvedValue(undefined),
            lockCommitmentContext: jest.fn().mockResolvedValue({}),
            lockInvoiceRow: jest.fn().mockResolvedValue(undefined),
          },
        },
      ],
    }).compile();

    service = module.get(SalesService);
    jest.clearAllMocks();
    tx.invoiceSequence.upsert.mockResolvedValue({ current: 1 });
  });

  it('does not expose identity resolution state from invoice detail vehicles', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'invoice-1',
      items: [],
      vehicle: {
        id: 'vehicle-1',
        identity_resolution_generation: 'generation-1',
        identity_resolution_token: 'token-1',
      },
    });

    const result = await service.findOne('invoice-1');

    expect(result.vehicle).not.toHaveProperty('identity_resolution_generation');
    expect(result.vehicle).not.toHaveProperty('identity_resolution_token');
  });

  it.each([
    ['the recipient of the order', 'company-1', 'PO-1', true],
    ['somebody else', 'company-2', null, false],
  ])(
    'AUT-4910: findOne for a draft to %s -> %s: number %s, applies %s',
    async (_label, recipientId, number, applies) => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: 'invoice-1',
        items: [],
        customer_id: recipientId,
        sales_order: {
          order_number: 'SO-1',
          customer_id: 'private-1',
          bill_to_customer_id: 'company-1',
          payer_order_number: 'PO-1',
        },
      });

      const result = await service.findOne('invoice-1');

      expect(result.sales_order).toMatchObject({
        payer_order_number: number,
        order_number_applies: applies,
      });
    },
  );

  const PRICED = { quantity: '1', unit_price: '10.00', tax_rate: '20' };

  it('AUT-3329: findOne names the UID threshold for a draft of an AT seller', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'invoice-1',
      status: 'DRAFT',
      legal_entity_id: 'le-1',
      vehicle: null,
      items: [],
    });
    mockPrisma.legalEntity.findFirst.mockResolvedValueOnce({
      country_iso: 'AT',
    });

    const result = await service.findOne('invoice-1');

    expect(result).toMatchObject({ recipient_uid_threshold_gross: '10000.00' });
  });

  it('AUT-1629: findOne loads invoice lines in document order and returns them unchanged', async () => {
    const lines = ['E', 'D', 'C', 'B', 'A'].map((id, position) => ({
      id,
      position,
      quantity: '1',
      unit_price: '10.00',
      tax_rate: '20',
    }));
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'invoice-1',
      vehicle: null,
      items: lines,
    });

    const result = await service.findOne('invoice-1');

    expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          items: {
            orderBy: INVOICE_ITEM_LINE_ORDER,
            include: { catalog_item: { select: { sku: true } } },
          },
        }),
      }),
    );
    expect(result.items.map((item: { id: string }) => item.id)).toEqual([
      'E',
      'D',
      'C',
      'B',
      'A',
    ]);
  });

  it('AUT-2848: findOne and findAll carry the invoice site name and keep the allowed-site scope', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'invoice-1',
      site_id: 'graz',
      site: { name: 'Graz' },
      vehicle: null,
      items: [],
    });
    mockPrisma.invoice.findMany.mockResolvedValue([]);

    const result = await service.findOne('invoice-1');
    await service.findAll(10, 1);

    expect(result).toMatchObject({ site_id: 'graz', site: { name: 'Graz' } });
    const include = expect.objectContaining({
      site: { select: { name: true } },
    });
    expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: expect.anything() }),
        include,
      }),
    );
    expect(mockPrisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ include }),
    );
  });

  it('AUT-1636: findOne returns the catalog part number of a line as sku, null for free lines', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'invoice-1',
      vehicle: null,
      items: [
        { ...PRICED, id: 'L1', catalog_item: { sku: 'OIL-1' } },
        { ...PRICED, id: 'L2', catalog_item: null },
      ],
    });

    const result = await service.findOne('invoice-1');

    expect(result.items).toEqual([
      { ...PRICED, id: 'L1', net_amount: '10.00', sku: 'OIL-1' },
      { ...PRICED, id: 'L2', net_amount: '10.00', sku: null },
    ]);
  });

  it('returns 409 when finalizing a stale DRAFT invoice', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date('2026-04-01'),
      items: [],
      total_gross: new Prisma.Decimal('0'),
      sales_order_id: 'so-1',
      workshop_order_id: null,
      vehicle_sale_id: null,
    });
    tx.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date('2026-04-01'),
      items: [],
      customer: { id: 'customer-1' },
      vehicle: null,
    });
    tx.invoice.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.finalize('inv-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.invoice.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'inv-1',
        tenant_id: 'tenant-1',
        status: InvoiceStatus.DRAFT,
      },
      data: expect.objectContaining({ status: InvoiceStatus.FINALIZED }),
    });
  });

  it('returns 409 when the linked sales order status changed concurrently', async () => {
    mockPrisma.invoice.findFirst.mockResolvedValue({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date('2026-04-01'),
      items: [],
      total_gross: new Prisma.Decimal('0'),
      sales_order_id: 'so-1',
      workshop_order_id: null,
      vehicle_sale_id: null,
    });
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });
    tx.invoice.findFirst
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        date: new Date('2026-04-01'),
        items: [],
        customer: { id: 'customer-1' },
        vehicle: null,
      })
      .mockResolvedValueOnce({
        id: 'inv-1',
        status: InvoiceStatus.FINALIZED,
        items: [],
        customer: true,
      });
    tx.salesOrder.findFirst.mockResolvedValue({
      status: SalesOrderStatus.COMPLETED,
    });
    tx.salesOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.finalize('inv-1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(tx.salesOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'so-1',
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        status: SalesOrderStatus.COMPLETED,
      },
      data: { status: SalesOrderStatus.INVOICED },
    });
  });

  describe('findAll page (AUT-2538)', () => {
    it('WHEN limit=2 on page 3 THEN the query takes 2 rows and skips 4, without line items', async () => {
      mockPrisma.invoice.findMany.mockResolvedValue([]);

      await service.findAll(2, 3);

      const args = mockPrisma.invoice.findMany.mock.calls.at(-1)?.[0];
      expect(args).toMatchObject({ take: 2, skip: 4 });
      expect(args.include).not.toHaveProperty('items');
    });
  });

  describe('invoice line validation (AUT-1583)', () => {
    const line = { quantity: 1, unitPrice: 50, taxRate: 20 };
    const expectCode = async (promise: Promise<unknown>, code: string) => {
      const error = await promise.then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code,
      });
    };

    beforeEach(() => {
      mockDraft({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        global_discount_type: null,
        global_discount_value: null,
        items: [],
      });
      mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
      tx.invoice.updateMany.mockClear();
    });

    const draftFor = (customerId: string) => ({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      customer_id: customerId,
      sales_order_id: 'so-1',
      global_discount_type: null,
      global_discount_value: null,
      items: [],
    });
    const saveRecipient = async (from: string, to: string) => {
      mockDraft(draftFor(from));
      tx.salesOrder.updateMany.mockClear();
      await service.updateDraft('inv-1', {
        customerId: to,
        items: [{ ...line, description: 'Labor' }],
      });
      return tx.salesOrder.updateMany.mock.calls;
    };
    const hiddenOrderOnly = {
      id: 'so-1',
      tenant_id: 'tenant-1',
      invoice_only: true,
    };

    it('AUT-4910: another recipient clears the number of the hidden order only, in one write', async () => {
      await expect(saveRecipient('cust-1', 'cust-2')).resolves.toEqual([
        [
          {
            where: hiddenOrderOnly,
            data: { customer_id: 'cust-2', payer_order_number: null },
          },
        ],
      ]);
    });

    it("AUT-4910: the same recipient keeps the customer's order number", async () => {
      await expect(saveRecipient('cust-1', 'cust-1')).resolves.toStrictEqual([
        [{ where: hiddenOrderOnly, data: { customer_id: 'cust-1' } }],
      ]);
    });

    it('AUT-4910: B -> C -> B on a draft never writes to a real order', async () => {
      const calls = [
        ...(await saveRecipient('cust-b', 'cust-c')),
        ...(await saveRecipient('cust-c', 'cust-b')),
      ];

      expect(calls).toHaveLength(2);
      for (const [args] of calls) {
        expect(args).toMatchObject({ where: hiddenOrderOnly });
      }
    });

    it.each([
      ['cust-1', 'PO-1', true],
      ['cust-2', null, false],
    ])(
      'AUT-4910: the save answer of a draft to %s still carries its order',
      async (recipient, number, applies) => {
        mockDraft(draftFor('cust-1'));
        tx.invoice.findFirst.mockResolvedValueOnce({
          ...draftFor(recipient),
          sales_order: { customer_id: 'cust-1', payer_order_number: 'PO-1' },
        });

        await expect(
          service.updateDraft('inv-1', {
            customerId: recipient,
            items: [{ ...line, description: 'Labor' }],
          }),
        ).resolves.toMatchObject({
          sales_order: {
            payer_order_number: number,
            order_number_applies: applies,
          },
        });
      },
    );

    it('AUT-2424: returns 404 for a draft of another location and changes nothing', async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(null);

      await expect(
        service.updateDraft('inv-1', {
          customerId: 'cust-1',
          items: [{ ...line, description: 'Labor' }],
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'inv-1',
            tenant_id: 'tenant-1',
            site_id: { in: ['site-1'] },
          },
        }),
      );
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-2424: refuses a workshop draft on sales PATCH', async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        workshop_order_id: 'wo-1',
        items: [],
      });

      await expectCode(
        service.updateDraft('inv-1', {
          customerId: 'cust-1',
          items: [{ ...line, description: 'Labor' }],
        }),
        'INVOICE_WORKSHOP_DRAFT_USE_WORKSHOP_FLOW',
      );
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a whitespace-only description on PATCH', async () => {
      await expectCode(
        service.updateDraft('inv-1', {
          customerId: 'cust-1',
          items: [{ ...line, description: '   ' }],
        }),
        'INVOICE_ITEM_DESCRIPTION_REQUIRED',
      );
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('rejects quantity <= 0 on PATCH', async () => {
      for (const quantity of [0, -2]) {
        await expectCode(
          service.updateDraft('inv-1', {
            customerId: 'cust-1',
            items: [{ ...line, quantity, description: 'Labor' }],
          }),
          'INVOICE_ITEM_QUANTITY_INVALID',
        );
      }
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a negative invoice total on PATCH', async () => {
      await expectCode(
        service.updateDraft('inv-1', {
          customerId: 'cust-1',
          items: [{ ...line, unitPrice: -50, description: 'Labor' }],
        }),
        'INVOICE_TOTAL_NEGATIVE',
      );
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('AUT-2424: returns 404 on finalize of a draft of another location and allocates no number', async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue(null);

      await expect(service.finalize('inv-1')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(mockPrisma.invoice.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'inv-1',
            tenant_id: 'tenant-1',
            site_id: { in: ['site-1'] },
          },
        }),
      );
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
      expect(tx.invoiceSequence.upsert).not.toHaveBeenCalled();
    });

    it('re-checks stored lines on finalize', async () => {
      const draft = {
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        sales_order_id: 'so-1',
        total_gross: new Prisma.Decimal('-60'),
        items: [
          {
            description: '  ',
            quantity: new Prisma.Decimal('1'),
            tax_rate: new Prisma.Decimal('20'),
          },
        ],
      };
      mockPrisma.invoice.findFirst.mockResolvedValue(draft);
      await expectCode(
        service.finalize('inv-1'),
        'INVOICE_ITEM_DESCRIPTION_REQUIRED',
      );

      draft.items = [
        {
          description: 'Labor',
          quantity: new Prisma.Decimal('1'),
          tax_rate: new Prisma.Decimal('20'),
        },
      ];
      await expectCode(service.finalize('inv-1'), 'INVOICE_TOTAL_NEGATIVE');
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });

    it('rejects a stored 33 % rate on finalize with the line number (AUT-1607)', async () => {
      mockPrisma.invoice.findFirst.mockResolvedValue({
        id: 'inv-1',
        status: InvoiceStatus.DRAFT,
        sales_order_id: 'so-1',
        total_gross: new Prisma.Decimal('60'),
        items: [
          {
            description: 'A',
            quantity: new Prisma.Decimal('1'),
            tax_rate: new Prisma.Decimal('20'),
          },
          {
            description: 'B',
            quantity: new Prisma.Decimal('1'),
            tax_rate: new Prisma.Decimal('33'),
          },
        ],
      });
      await expect(service.finalize('inv-1')).rejects.toMatchObject({
        response: { code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED', line: 2 },
      });
      expect(tx.invoice.updateMany).not.toHaveBeenCalled();
    });
  });

  it('Scenario 6: updateDraft keeps existing item discounts and includes them in totals', async () => {
    mockDraft({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      global_discount_type: null,
      global_discount_value: null,
      items: [
        {
          id: 'item-1',
          workshop_task_line_item_id: 'wtl-1',
          catalog_item_id: null,
          description: 'Labor',
          line_discount_type: DiscountType.PERCENTAGE,
          line_discount_value: new Prisma.Decimal('10.00'),
        },
      ],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'wtl-1' },
    ]);
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });

    await service.updateDraft('inv-1', {
      customerId: 'cust-1',
      items: [
        {
          workshopTaskLineItemId: 'wtl-1',
          description: 'Labor',
          quantity: 1,
          unitPrice: 100,
          taxRate: 20,
        },
      ],
    });

    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          total_net: new Prisma.Decimal('90.00'),
          total_tax: new Prisma.Decimal('18.00'),
          total_gross: new Prisma.Decimal('108.00'),
        }),
      }),
    );
    expect(tx.invoiceItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          workshop_task_line_item_id: 'wtl-1',
          line_discount_type: DiscountType.PERCENTAGE,
          line_discount_value: new Prisma.Decimal('10.00'),
        }),
      ],
    });
  });

  it('updateDraft persists the supply date range on the draft', async () => {
    mockDraft({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      global_discount_type: null,
      global_discount_value: null,
      supply_date_from: null,
      supply_date_to: null,
      items: [],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });

    await service.updateDraft('inv-1', {
      customerId: 'cust-1',
      supplyDateFrom: '2026-11-03',
      supplyDateTo: '2026-11-05',
      items: [
        { description: 'Labor', quantity: 1, unitPrice: 100, taxRate: 20 },
      ],
    });

    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'inv-1', tenant_id: 'tenant-1' }),
        data: expect.objectContaining({
          supply_date_from: new Date('2026-11-03T00:00:00.000Z'),
          supply_date_to: new Date('2026-11-05T00:00:00.000Z'),
        }),
      }),
    );
  });

  it('AUT-3328: updateDraft refuses an impossible year and writes nothing', async () => {
    mockDraft({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date(),
      global_discount_type: null,
      global_discount_value: null,
      supply_date_from: null,
      supply_date_to: null,
      items: [],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });

    await expect(
      service.updateDraft('inv-1', {
        customerId: 'cust-1',
        supplyDateFrom: '0026-11-03',
        items: [
          { description: 'Labor', quantity: 1, unitPrice: 100, taxRate: 20 },
        ],
      }),
    ).rejects.toMatchObject({
      response: { code: 'INVOICE_DATE_OUT_OF_RANGE' },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('updateDraft stores a due date set by hand and marks it manual', async () => {
    mockDraft({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date('2026-12-14T12:00:00.000Z'),
      global_discount_type: null,
      global_discount_value: null,
      supply_date_from: null,
      supply_date_to: null,
      items: [],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });

    await service.updateDraft('inv-1', {
      customerId: 'cust-1',
      dueDate: '2026-12-14',
      items: [
        { description: 'Labor', quantity: 1, unitPrice: 100, taxRate: 20 },
      ],
    });

    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          due_date: new Date('2026-12-14T12:00:00.000Z'),
          due_date_manual: true,
        }),
      }),
    );
  });

  it('updateDraft rejects a due date before the invoice date with 422 and its own code', async () => {
    mockDraft({
      id: 'inv-1',
      status: InvoiceStatus.DRAFT,
      date: new Date('2026-12-14T12:00:00.000Z'),
      global_discount_type: null,
      global_discount_value: null,
      supply_date_from: null,
      supply_date_to: null,
      items: [],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });

    const call = service.updateDraft('inv-1', {
      customerId: 'cust-1',
      dueDate: '2026-12-01',
      items: [
        { description: 'Labor', quantity: 1, unitPrice: 100, taxRate: 20 },
      ],
    });

    await expect(call).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(call).rejects.toMatchObject({
      response: { code: 'INVOICE_DUE_BEFORE_INVOICE_DATE' },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('Scenario 6: updateDraft keeps existing global discount alongside line discounts', async () => {
    mockDraft({
      id: 'inv-2',
      status: InvoiceStatus.DRAFT,
      global_discount_type: DiscountType.FLAT_AMOUNT,
      global_discount_value: new Prisma.Decimal('10.00'),
      items: [
        {
          id: 'item-1',
          workshop_task_line_item_id: 'wtl-1',
          catalog_item_id: null,
          description: 'Labor',
          line_discount_type: DiscountType.PERCENTAGE,
          line_discount_value: new Prisma.Decimal('10.00'),
        },
      ],
    });
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'cust-1' });
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'wtl-1' },
    ]);
    tx.invoice.updateMany.mockResolvedValue({ count: 1 });

    await service.updateDraft('inv-2', {
      customerId: 'cust-1',
      items: [
        {
          workshopTaskLineItemId: 'wtl-1',
          description: 'Labor',
          quantity: 1,
          unitPrice: 100,
          taxRate: 20,
        },
      ],
    });

    expect(tx.invoice.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          total_net: new Prisma.Decimal('80.00'),
          total_tax: new Prisma.Decimal('16.00'),
          total_gross: new Prisma.Decimal('96.00'),
        }),
      }),
    );
  });
});
