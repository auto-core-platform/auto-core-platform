import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { SALES_ORDER_INVOICE_SELECT } from '../helpers/sales-order-query.helpers.js';
import {
  DiscountType,
  InvoiceStatus,
  Prisma,
  SalesOrderStatus,
} from '@prisma/client';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { SiteContextService } from '../../site/site-context.service.js';
import { FinanceService } from '../../finance/finance.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { vehicleAfterUpdate } from '../helpers/sales-order-update.helpers.js';
import { SalesOrderService } from './sales-order.service.js';
import { SalesPickService } from './sales-pick.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { DownPaymentCancellationService } from '../../credit-notes/down-payment-cancellation.service.js';

type FoundSalesOrder = Awaited<ReturnType<SalesOrderService['findOne']>>;

// Complete findOne result; the update and confirm paths under test never read the neutral fields.
function foundSalesOrder(
  overrides: Partial<FoundSalesOrder> = {},
): FoundSalesOrder {
  return {
    id: 'so-1',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    order_number: 'SO-2026-0001',
    order_number_search: 'SO20260001',
    customer_id: 'cust-1',
    bill_to_customer_id: null,
    bill_to_customer: null,
    payer_order_number: null,
    vehicle_id: null,
    status: SalesOrderStatus.DRAFT,
    show_parts_discount: null,
    total_amount: new Prisma.Decimal(20),
    notes: null,
    cancel_reason: null,
    cancelled_at: null,
    quote_valid_until: null,
    follow_up_of_id: null,
    follow_up_of: null,
    follow_ups: [],
    invoice_only: false,
    createdAt: new Date(),
    updatedAt: new Date(),
    customer: {
      id: 'cust-1',
      tenant_id: 'tenant-1',
      type: 'PRIVATE',
      company_name: null,
      first_name: 'Max',
      last_name: 'Mustermann',
      email: null,
      phone: null,
      phone_digits: null,
      phone_kind: null,
      phone_note: null,
      further_phones: [],
      further_phone_digits: null,
      search_key: null,
      phonetic_codes: [],
      is_warranty_payer: false,
      is_walk_in: false,
      vat_id: null,
      address_street: null,
      address_city: null,
      address_zip: null,
      address_country: null,
      contact_email_ok: false,
      preferred_language: null,
      vat_flat_rate_farmer: false,
      parts_discount_percent: null,
      legacy_restricted_at: null,
      legacy_restricted_reason: null,
      block_level: 'NONE',
      block_reason: null,
      salutation: null,
      title: null,
      title_suffix: null,
      letter_salutation: null,
      payment_terms_days: null,
      payment_terms_text: null,
      payment_mode: null,
      credit_limit: null,
      default_bill_to_customer_id: null,
      labor_price_group_id: null,
      parts_price_group_id: null,
      show_parts_discount: true,
      requires_order_number: false,
      requires_approval: false,
      counter_collective_billing: false,
      erasure_requested_at: null,
      erasure_requested_by_user_id: null,
      erasure_response_due_at: null,
      erasure_response_completed_at: null,
      field_history: null,
      custom_fields: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    },
    vehicle: null,
    invoice: null,
    delivery: null,
    items: [],
    ...overrides,
  };
}

describe('SalesOrderService', () => {
  let service: SalesOrderService;

  /** AUT-4520: the create-invoice step reads the limit of the payer; none is set here. */
  const withoutCreditLimit = async () => ({ customer: { credit_limit: null } });

  const mockPrisma = {
    $transaction: jest.fn(),
    $queryRaw: jest.fn(),
    catalogItem: {
      count: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
    },
    financeSettings: { findFirst: jest.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: jest.fn().mockResolvedValue([]) },
    customer: {
      findFirst: jest.fn(),
    },
    salesOrder: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      delete: jest.fn(),
      deleteMany: jest.fn(),
      updateMany: jest.fn(),
    },
    salesOrderItemReservation: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    salesOrderItemPick: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    vehicle: {
      findFirst: jest.fn(),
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
    site: {
      findFirst: jest.fn().mockResolvedValue({
        legal_entity: { country_iso: 'AT' },
      }),
    },
  };

  const transactionContext = {
    $queryRaw: jest.fn(),
    salesOrderItemReservation: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    financeSettings: {
      upsert: jest.fn(),
      update: jest.fn(),
    },
    salesOrder: {
      create: jest.fn(),
      updateMany: jest.fn(),
      findFirst: jest.fn(),
      // AUT-4520: the credit limit check reads the order with the limit of its payer.
      findFirstOrThrow: jest
        .fn()
        .mockResolvedValue({ customer: { credit_limit: null } }),
      deleteMany: jest.fn(),
    },
    salesOrderItem: {
      findMany: jest.fn().mockResolvedValue([]),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({ _sum: { total: null } }),
    },
    customer: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
    invoice: {
      findFirst: jest.fn().mockResolvedValue(null),
    },
  };

  // Inside the transaction the order is read again, under the row lock.
  const readLockedOrder = async () => ({
    ...(await service.findOne('so-1')),
    status: SalesOrderStatus.DRAFT,
  });
  const revenueGroupDb = {
    $queryRaw: jest.fn(async () => [{ id: 'site-1', is_active: true }]),
    financeSettings: mockPrisma.financeSettings,
    salesOrderItemReservation: mockPrisma.salesOrderItemReservation,
    salesOrderItem: transactionContext.salesOrderItem,
    revenueGroup: mockPrisma.revenueGroup,
    catalogItem: mockPrisma.catalogItem,
  };

  const mockSalesPicks = {
    releaseForReductions: jest.fn().mockResolvedValue(undefined),
    releaseForOrder: jest.fn().mockResolvedValue(undefined),
    releasePicks: jest.fn(),
    findScope: jest
      .fn()
      .mockResolvedValue({ tenantId: 'tenant-1', siteId: 'site-1' }),
  };

  const mockFinance = {
    validateTransactionDate: jest.fn(),
  };

  const mockSiteContext = {
    getSiteId: jest.fn().mockResolvedValue('site-1'),
    listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
  };

  const mockTenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb-user-1' }),
  };

  const mockAudit = { recordTenantMutation: jest.fn() };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SalesOrderService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: FinanceService, useValue: mockFinance },
        { provide: SalesPickService, useValue: mockSalesPicks },
        { provide: AuditService, useValue: mockAudit },
        {
          provide: DownPaymentCancellationService,
          useValue: {
            creditOpenDownPayments: jest.fn().mockResolvedValue([]),
            requestPdfs: jest.fn(),
          },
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

    service = module.get<SalesOrderService>(SalesOrderService);
    jest.clearAllMocks();
    // Row locks: one active site row, or the one locked order row.
    transactionContext.$queryRaw.mockResolvedValue([
      { id: 'site-1', is_active: true },
    ]);
  });

  it('does not expose identity resolution state from created sales order vehicles', async () => {
    const vehicle = {
      id: 'vehicle-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
    };
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'customer-1' });
    transactionContext.$queryRaw.mockResolvedValue([
      { id: 'site-1', is_active: true },
    ]);
    transactionContext.financeSettings.upsert.mockResolvedValue({});
    transactionContext.financeSettings.update.mockResolvedValue({
      sales_order_prefix: 'SO-2026-',
      next_sales_order_number: 1002,
    });
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );
    transactionContext.salesOrder.create.mockResolvedValue({
      id: 'so-1',
      items: [],
      vehicle,
    });

    const result = await service.create({
      customer_id: 'customer-1',
      items: [],
    });

    expect(result.vehicle).not.toHaveProperty('identity_resolution_generation');
    expect(result.vehicle).not.toHaveProperty('identity_resolution_token');
  });

  it.each([
    [' PO-4910 ', 'PO-4910'],
    ['   ', null],
  ])(
    "creates an order with the customer's order number %j as %j (AUT-4910)",
    async (sent, stored) => {
      mockPrisma.customer.findFirst.mockResolvedValue({ id: 'customer-1' });
      transactionContext.financeSettings.upsert.mockResolvedValue({});
      transactionContext.financeSettings.update.mockResolvedValue({
        sales_order_prefix: 'SO-2026-',
        next_sales_order_number: 1002,
      });
      mockPrisma.$transaction.mockImplementation(async (callback: any) =>
        callback(transactionContext),
      );
      transactionContext.salesOrder.create.mockResolvedValue({
        id: 'so-1',
        items: [],
      });

      await service.create({
        customer_id: 'customer-1',
        items: [],
        payerOrderNumber: sent,
      });

      expect(transactionContext.salesOrder.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ payer_order_number: stored }),
        }),
      );
    },
  );

  it.each([
    ['SO-2026-', 3, '2026-06-15T12:00:00.000Z', 'SO-2026-0002'],
    ['SO-2026-', 11, '2026-06-15T12:00:00.000Z', 'SO-2026-0010'],
    ['SO-{YYYY}-', 1002, '2027-01-02T12:00:00.000Z', 'SO-2027-1001'],
  ])(
    'builds a zero-padded order number for prefix %s, counter %i (AUT-1631/AUT-1632)',
    async (prefix, counter, now, expected) => {
      jest.useFakeTimers({ now: new Date(now) });
      try {
        mockPrisma.customer.findFirst.mockResolvedValue({ id: 'customer-1' });
        transactionContext.$queryRaw.mockResolvedValue([
          { id: 'site-1', is_active: true },
        ]);
        transactionContext.financeSettings.upsert.mockResolvedValue({});
        transactionContext.financeSettings.update.mockResolvedValue({
          sales_order_prefix: prefix,
          next_sales_order_number: counter,
        });
        mockPrisma.$transaction.mockImplementation(async (callback: any) =>
          callback(transactionContext),
        );
        transactionContext.salesOrder.create.mockResolvedValue({
          id: 'so-1',
          items: [],
        });

        await service.create({ customer_id: 'customer-1', items: [] });

        expect(transactionContext.salesOrder.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ order_number: expected }),
          }),
        );
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('checks line rates against the order site legal entity country within the tenant', async () => {
    mockPrisma.customer.findFirst.mockResolvedValue({ id: 'customer-1' });
    mockPrisma.catalogItem.count.mockResolvedValue(1);
    mockPrisma.site.findFirst.mockResolvedValueOnce({
      legal_entity: { country_iso: 'DE' },
    });
    const item = {
      catalog_item_id: '00000000-0000-4000-8000-000000000001',
      description: 'Teil',
      quantity: 1,
      unit_price: 10,
    };

    await expect(
      service.create({
        customer_id: 'customer-1',
        items: [{ ...item, tax_rate: 13 }],
      }),
    ).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_TAX_RATE_NOT_ALLOWED' },
    });
    expect(mockPrisma.site.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: expect.any(String) }),
      }),
    );
  });

  it('does not expose identity resolution state from listed sales order vehicles', async () => {
    const vehicle = {
      id: 'vehicle-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
    };
    mockPrisma.salesOrder.findMany.mockResolvedValue([{ id: 'so-1', vehicle }]);
    mockPrisma.salesOrder.count.mockResolvedValue(1);

    const result = await service.findAll();

    expect(result.data[0].vehicle).not.toHaveProperty(
      'identity_resolution_generation',
    );
    expect(result.data[0].vehicle).not.toHaveProperty(
      'identity_resolution_token',
    );
  });

  it('findAll uses paginated query path when prisma args are provided', async () => {
    mockPrisma.salesOrder.findMany.mockResolvedValue([
      { id: 'so-1', vehicle: null },
    ]);
    mockPrisma.salesOrder.count.mockResolvedValue(5);

    const result = await service.findAll({
      where: { status: SalesOrderStatus.DRAFT },
      skip: 10,
      take: 10,
    });

    expect(mockPrisma.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: SalesOrderStatus.DRAFT,
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          invoice_only: false,
        },
        skip: 10,
        take: 10,
      }),
    );
    expect(mockPrisma.salesOrder.count).toHaveBeenCalledWith({
      where: {
        status: SalesOrderStatus.DRAFT,
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        invoice_only: false,
      },
    });
    expect(result.total).toBe(5);
  });

  it('findAll filters by status when a status string is provided', async () => {
    mockPrisma.salesOrder.findMany.mockResolvedValue([
      { id: 'so-1', vehicle: null },
    ]);

    await service.findAll(SalesOrderStatus.CONFIRMED);

    expect(mockPrisma.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          invoice_only: false,
          status: SalesOrderStatus.CONFIRMED,
        },
      }),
    );
    expect(mockPrisma.salesOrder.count).not.toHaveBeenCalled();
  });

  it('does not expose identity resolution state from sales order detail vehicles', async () => {
    const vehicle = {
      id: 'vehicle-1',
      identity_resolution_generation: 'generation-1',
      identity_resolution_token: 'token-1',
    };
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      items: [],
      vehicle,
    });

    const result = await service.findOne('so-1');

    expect(result.vehicle).not.toHaveProperty('identity_resolution_generation');
    expect(result.vehicle).not.toHaveProperty('identity_resolution_token');
  });

  it('loads the linked invoice with number and status (AUT-1627)', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      items: [],
      vehicle: null,
      invoice: {
        id: 'inv-1',
        invoice_number: null,
        draft_number: 'RE-D-14',
        status: 'DRAFT',
      },
    });

    const result = await service.findOne('so-1');

    expect(mockPrisma.salesOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          invoice: SALES_ORDER_INVOICE_SELECT,
        }),
      }),
    );
    expect(result.invoice).toEqual({
      id: 'inv-1',
      invoice_number: null,
      draft_number: 'RE-D-14',
      status: 'DRAFT',
    });
  });

  it('names the gross price of the loaner fee line, which the order total adds up (AUT-4724)', async () => {
    const line = (id: string, unitPrice: string) => ({
      id,
      quantity: new Prisma.Decimal(1),
      total: new Prisma.Decimal(unitPrice),
      unit_price: new Prisma.Decimal(unitPrice),
      tax_rate: new Prisma.Decimal(20),
    });
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      items: [line('item-1', '29.17'), line('item-2', '10.00')],
      vehicle: null,
      loaner_fee_booking: { fee_unit_price_cents: 3500 },
    });

    const result = await service.findOne('so-1');

    expect(result.items.map((item) => item.gross_unit_price)).toEqual([
      '35.00',
      null,
    ]);
    expect(result).not.toHaveProperty('loaner_fee_booking');
  });

  it('reports the open picked quantity per line', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      items: [{ id: 'item-1' }, { id: 'item-2' }],
      vehicle: null,
    });
    mockPrisma.salesOrderItemPick.findMany.mockResolvedValueOnce([
      {
        sales_order_item_id: 'item-1',
        quantity: new Prisma.Decimal(3),
        released_quantity: new Prisma.Decimal(1),
        consumed_quantity: new Prisma.Decimal(0),
      },
    ]);

    const result = await service.findOne('so-1');

    expect(result.items.map((item) => item.picked_quantity)).toEqual([
      '2',
      '0',
    ]);
  });

  it.each([
    [
      'clears the vehicle on a customer change',
      { customer_id: 'cust-2' },
      null,
    ],
    [
      'keeps a vehicle named with the new customer',
      { customer_id: 'cust-2', vehicle_id: 'veh-2' },
      'veh-2',
    ],
    [
      'leaves the vehicle of the same customer',
      { customer_id: 'cust-1' },
      undefined,
    ],
    ['leaves the vehicle on a notes change', { notes: 'x' }, undefined],
  ])('%s (AUT-3376)', (_name, dto, expected) => {
    expect(
      vehicleAfterUpdate(
        'cust-1',
        dto as Parameters<typeof vehicleAfterUpdate>[1],
      ),
    ).toBe(expected);
  });

  it.each([
    ['items', { items: [] }],
    ['customer_id', { customer_id: 'cust-2' }],
    ['vehicle_id', { vehicle_id: 'veh-2' }],
  ])('rejects %s changes on an invoiced order', async (_name, dto) => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        foundSalesOrder({ status: SalesOrderStatus.INVOICED }),
      );
    await expect(service.update('so-1', dto)).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_INVOICED_LOCKED' },
    });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('rejects item changes on an order with a linked invoice', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        invoice: {
          id: 'inv-1',
          invoice_number: 'RE-1',
          draft_number: 'RE-D-1',
          status: InvoiceStatus.DRAFT,
        },
      }),
    );
    await expect(service.update('so-1', { items: [] })).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_INVOICED_LOCKED' },
    });
  });

  it('still allows notes on an invoiced order', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        foundSalesOrder({ status: SalesOrderStatus.INVOICED }),
      );
    mockPrisma.$transaction.mockResolvedValue({ id: 'so-1' });
    const result = await service.update('so-1', { notes: 'Hinweis' });
    expect(result).toEqual({ id: 'so-1' });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['items', { items: [] }],
    ['customer_id', { customer_id: 'cust-2' }],
    ['siteId', { siteId: 'site-2' }],
    ['status', { status: SalesOrderStatus.INVOICED }],
  ])(
    'rejects %s changes on a delivered order (AUT-4530)',
    async (_name, dto) => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue(
          foundSalesOrder({ status: SalesOrderStatus.DELIVERED }),
        );
      await expect(service.update('so-1', dto)).rejects.toMatchObject({
        status: 409,
        response: { code: 'SALES_ORDER_ALREADY_DELIVERED' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it('still allows notes on a delivered order (AUT-4530)', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        foundSalesOrder({ status: SalesOrderStatus.DELIVERED }),
      );
    mockPrisma.$transaction.mockResolvedValue({ id: 'so-1' });
    await expect(service.update('so-1', { notes: 'Hinweis' })).resolves.toEqual(
      { id: 'so-1' },
    );
  });

  it('creates no invoice for a delivered order (AUT-4530)', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        foundSalesOrder({ status: SalesOrderStatus.DELIVERED }),
      );
    await expect(service.createInvoiceFromOrder('so-1')).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_ALREADY_DELIVERED' },
    });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('releases picks of lowered lines inside the update transaction', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(foundSalesOrder());
    mockPrisma.catalogItem.count.mockResolvedValue(1);
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      items: [],
    });
    // AUT-3363: the stock locks of the edit and of its release read the lines first.
    transactionContext.salesOrderItem.findMany
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    transactionContext.salesOrderItem.findMany.mockResolvedValueOnce([
      {
        id: 'item-1',
        catalog_item_id: 'item-1',
        description: 'Oil Filter',
        quantity: new Prisma.Decimal(3),
        unit_price: new Prisma.Decimal(10),
        tax_rate: new Prisma.Decimal(20),
      },
    ]);
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', {
      items: [
        {
          id: 'item-1',
          catalog_item_id: 'item-1',
          description: 'Oil Filter',
          quantity: 1,
          unit_price: 10,
          tax_rate: 20,
        },
      ],
    });

    expect(mockSalesPicks.releaseForReductions).toHaveBeenCalledWith(
      transactionContext,
      [
        expect.objectContaining({
          id: 'item-1',
          nextQuantity: new Prisma.Decimal(1),
        }),
      ],
      { tenantId: 'tenant-1', siteId: 'site-1' },
    );
  });

  it('refuses an invoice for an order without items with 422 and creates nothing (AUT-1630)', async () => {
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(foundSalesOrder({ items: [] }));

    await expect(service.createInvoiceFromOrder('so-1')).rejects.toMatchObject({
      status: 422,
      response: { code: 'SALES_ORDER_NO_ITEMS' },
    });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('refuses a second invoice with a code that names the existing one (AUT-1595)', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        invoice: {
          id: 'inv-existing',
          invoice_number: null,
          draft_number: 'RE-D-2',
          status: InvoiceStatus.DRAFT,
        },
      }),
    );

    await expect(service.createInvoiceFromOrder('so-1')).rejects.toMatchObject({
      response: {
        code: 'SALES_ORDER_HAS_INVOICE',
        invoiceId: 'inv-existing',
      },
    });
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('names the invoice a concurrent request created first (AUT-1595)', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        items: [
          {
            id: 'item-1',
            tenant_id: 'tenant-1',
            sales_order_id: 'so-1',
            catalog_item_id: 'cat-1',
            catalog_item: null,
            picked_quantity: '0',
            reserved_quantity: '0',
            below_cost: false,
            replaces_item_no: null,
            replacement_list_price: null,
            gross_unit_price: null,
            line_kind: null,
            linked_line_id: null,
            core_charge_unit_net: null,
            core_charge_removed: false,
            deposit_unit_net: null,
            returned_core_quantity: null,
            starter_battery: false,
            is_labor: false,
            description: 'Brake pads',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal(10),
            tax_rate: new Prisma.Decimal(20),
            total: new Prisma.Decimal(10),
          } as FoundSalesOrder['items'][number],
        ],
      }),
    );
    mockPrisma.$transaction.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );
    const findInvoice = jest.fn().mockResolvedValue({ id: 'inv-race' });
    (mockPrisma as unknown as { invoice: unknown }).invoice = {
      findFirst: findInvoice,
    };

    await expect(service.createInvoiceFromOrder('so-1')).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_HAS_INVOICE', invoiceId: 'inv-race' },
    });
    expect(findInvoice).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', sales_order_id: 'so-1' },
      select: { id: true },
    });
  });

  it('confirms DRAFT sales order in the same transaction as invoice creation', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        notes: 'INTERNAL-ONLY-sales-order-note',
        items: [
          {
            id: 'item-1',
            tenant_id: 'tenant-1',
            sales_order_id: 'so-1',
            catalog_item_id: 'cat-1',
            catalog_item: null,
            picked_quantity: '0',
            reserved_quantity: '0',
            below_cost: false,
            replaces_item_no: null,
            replacement_list_price: null,
            gross_unit_price: null,
            line_kind: null,
            linked_line_id: null,
            core_charge_unit_net: null,
            core_charge_removed: false,
            deposit_unit_net: null,
            returned_core_quantity: null,
            starter_battery: false,
            is_labor: false,
            description: 'Brake pads',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal(10),
            tax_rate: new Prisma.Decimal(20),
            line_discount_type: null,
            line_discount_value: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            priced_at: null,
            total: new Prisma.Decimal(10),
            position: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    );

    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };

    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    expect(invoiceTransaction.salesOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'so-1',
          status: SalesOrderStatus.DRAFT,
        }),
        data: { status: SalesOrderStatus.CONFIRMED },
      }),
    );
    expect(invoiceTransaction.invoice.create).toHaveBeenCalled();
    const data = invoiceTransaction.invoice.create.mock.calls[0][0].data;
    expect(JSON.stringify(data)).not.toContain('INTERNAL-ONLY');
    expect(data.notes).toBeUndefined();
  });

  it('AUT-1629: createInvoiceFromOrder copies line order and position 1:1 for five lines', async () => {
    const items = ['E', 'D', 'C', 'B', 'A'].map((label, position) => ({
      id: `item-${label}`,
      tenant_id: 'tenant-1',
      sales_order_id: 'so-1',
      catalog_item_id: `cat-${label}`,
      catalog_item: null,
      picked_quantity: '0',
      reserved_quantity: '0',
      below_cost: false,
      replaces_item_no: null,
      replacement_list_price: null,
      gross_unit_price: null,
      line_kind: null,
      linked_line_id: null,
      core_charge_unit_net: null,
      core_charge_removed: false,
      deposit_unit_net: null,
      returned_core_quantity: null,
      starter_battery: false,
      is_labor: false,
      description: `Part ${label}`,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal('10.00'),
      tax_rate: new Prisma.Decimal(20),
      line_discount_type: null,
      line_discount_value: null,
      price_source: null,
      price_group_code: null,
      price_rule_id: null,
      price_rule_name: null,
      priced_at: null,
      total: new Prisma.Decimal('10.00'),
      position,
      createdAt: new Date('2026-12-06T02:25:59.844Z'),
      updatedAt: new Date('2026-12-06T02:25:59.844Z'),
    }));
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(foundSalesOrder({ items }));
    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };
    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    const created = invoiceTransaction.invoice.create.mock.calls[0][0].data
      .items.create as Array<{ description: string; position: number }>;
    expect(created.map((line) => [line.description, line.position])).toEqual([
      ['Part E', 0],
      ['Part D', 1],
      ['Part C', 2],
      ['Part B', 3],
      ['Part A', 4],
    ]);
  });

  it('AUT-1629: createInvoiceFromOrder numbers lines by display order when legacy order lines all have position 0', async () => {
    const items = ['E', 'D', 'C', 'B', 'A'].map((label, position) => ({
      id: `item-${label}`,
      tenant_id: 'tenant-1',
      sales_order_id: 'so-1',
      catalog_item_id: `cat-${label}`,
      catalog_item: null,
      picked_quantity: '0',
      reserved_quantity: '0',
      below_cost: false,
      replaces_item_no: null,
      replacement_list_price: null,
      gross_unit_price: null,
      line_kind: null,
      linked_line_id: null,
      core_charge_unit_net: null,
      core_charge_removed: false,
      deposit_unit_net: null,
      returned_core_quantity: null,
      starter_battery: false,
      is_labor: false,
      description: `Part ${label}`,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal('10.00'),
      tax_rate: new Prisma.Decimal(20),
      line_discount_type: null,
      line_discount_value: null,
      price_source: null,
      price_group_code: null,
      price_rule_id: null,
      price_rule_name: null,
      priced_at: null,
      total: new Prisma.Decimal('10.00'),
      position: 0,
      createdAt: new Date('2026-12-06T02:25:59.844Z'),
      updatedAt: new Date('2026-12-06T02:25:59.844Z'),
    }));
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(foundSalesOrder({ items }));
    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };
    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    const created = invoiceTransaction.invoice.create.mock.calls[0][0].data
      .items.create as Array<{ description: string; position: number }>;
    expect(created.map((line) => [line.description, line.position])).toEqual([
      ['Part E', 0],
      ['Part D', 1],
      ['Part C', 2],
      ['Part B', 3],
      ['Part A', 4],
    ]);
  });

  it('Scenario 3: createInvoiceFromOrder uses shared per-line half-up totals matching snapshot', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        items: [
          {
            id: 'item-1',
            tenant_id: 'tenant-1',
            sales_order_id: 'so-1',
            catalog_item_id: 'cat-1',
            catalog_item: null,
            picked_quantity: '0',
            reserved_quantity: '0',
            below_cost: false,
            replaces_item_no: null,
            replacement_list_price: null,
            gross_unit_price: null,
            line_kind: null,
            linked_line_id: null,
            core_charge_unit_net: null,
            core_charge_removed: false,
            deposit_unit_net: null,
            returned_core_quantity: null,
            starter_battery: false,
            is_labor: false,
            description: 'Part 1',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal('12.38'),
            tax_rate: new Prisma.Decimal(20),
            line_discount_type: null,
            line_discount_value: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            priced_at: null,
            total: new Prisma.Decimal('12.38'),
            position: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
          {
            id: 'item-2',
            tenant_id: 'tenant-1',
            sales_order_id: 'so-1',
            catalog_item_id: 'cat-2',
            catalog_item: null,
            picked_quantity: '0',
            reserved_quantity: '0',
            below_cost: false,
            replaces_item_no: null,
            replacement_list_price: null,
            gross_unit_price: null,
            line_kind: null,
            linked_line_id: null,
            core_charge_unit_net: null,
            core_charge_removed: false,
            deposit_unit_net: null,
            returned_core_quantity: null,
            starter_battery: false,
            is_labor: false,
            description: 'Part 2',
            quantity: new Prisma.Decimal(1),
            unit_price: new Prisma.Decimal('12.38'),
            tax_rate: new Prisma.Decimal(20),
            line_discount_type: null,
            line_discount_value: null,
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            priced_at: null,
            total: new Prisma.Decimal('12.38'),
            position: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    );

    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };

    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    expect(invoiceTransaction.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          total_net: new Prisma.Decimal('24.76'),
          total_tax: new Prisma.Decimal('4.95'),
          total_gross: new Prisma.Decimal('29.71'),
        }),
      }),
    );
  });

  it('createInvoiceFromOrder carries the line discount into the invoice draft', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(
      foundSalesOrder({
        items: [
          {
            id: 'item-1',
            tenant_id: 'tenant-1',
            sales_order_id: 'so-1',
            catalog_item_id: 'cat-1',
            catalog_item: null,
            picked_quantity: '0',
            reserved_quantity: '0',
            below_cost: false,
            replaces_item_no: null,
            replacement_list_price: null,
            gross_unit_price: null,
            line_kind: null,
            linked_line_id: null,
            core_charge_unit_net: null,
            core_charge_removed: false,
            deposit_unit_net: null,
            returned_core_quantity: null,
            starter_battery: false,
            is_labor: false,
            description: 'Oil filter',
            quantity: new Prisma.Decimal(2),
            unit_price: new Prisma.Decimal('50.00'),
            tax_rate: new Prisma.Decimal(20),
            line_discount_type: DiscountType.PERCENTAGE,
            line_discount_value: new Prisma.Decimal('10.00'),
            price_source: null,
            price_group_code: null,
            price_rule_id: null,
            price_rule_name: null,
            priced_at: null,
            total: new Prisma.Decimal('90.00'),
            position: 0,
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        ],
      }),
    );
    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };
    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    expect(invoiceTransaction.invoice.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          total_net: new Prisma.Decimal('90.00'),
          total_gross: new Prisma.Decimal('108.00'),
          items: {
            create: [
              expect.objectContaining({
                line_discount_type: DiscountType.PERCENTAGE,
                line_discount_value: new Prisma.Decimal('10.00'),
                price_source: null,
                price_group_code: null,
                price_rule_id: null,
                price_rule_name: null,
                priced_at: null,
                line_total: new Prisma.Decimal('100.00'),
              }),
            ],
          },
        }),
      }),
    );
  });

  it('AUT-2595: invoice lines get the catalog group, else the manual default group (no "Sales")', async () => {
    const line = (id: string, catalogItemId: string | null) => ({
      id,
      tenant_id: 'tenant-1',
      sales_order_id: 'so-1',
      catalog_item_id: catalogItemId,
      catalog_item: null,
      picked_quantity: '0',
      reserved_quantity: '0',
      below_cost: false,
      replaces_item_no: null,
      replacement_list_price: null,
      gross_unit_price: null,
      line_kind: null,
      linked_line_id: null,
      core_charge_unit_net: null,
      core_charge_removed: false,
      deposit_unit_net: null,
      returned_core_quantity: null,
      starter_battery: false,
      is_labor: false,
      description: id,
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(10),
      tax_rate: new Prisma.Decimal(20),
      line_discount_type: null,
      line_discount_value: null,
      price_source: null,
      price_group_code: null,
      price_rule_id: null,
      price_rule_name: null,
      priced_at: null,
      total: new Prisma.Decimal(10),
      position: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(
        foundSalesOrder({ items: [line('cat', 'cat-1'), line('free', null)] }),
      );
    mockPrisma.financeSettings.findFirst.mockResolvedValue({
      default_revenue_group_manual_id: 9,
    });
    mockPrisma.revenueGroup.findMany.mockResolvedValue([
      { id: 9, name: 'Sonstiges 20%', is_active: true },
    ]);
    mockPrisma.catalogItem.findMany.mockResolvedValue([
      { id: 'cat-1', revenue_group: { id: 7, name: 'Teile 20%' } },
    ]);
    const invoiceTransaction = {
      site: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
      },
      ...revenueGroupDb,
      salesOrder: {
        findFirst: jest.fn().mockImplementation(readLockedOrder),
        findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      invoice: {
        create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
      },
    };
    mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
      (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
        invoiceTransaction,
      ),
    );

    await service.createInvoiceFromOrder('so-1');

    const created = invoiceTransaction.invoice.create.mock.calls[0][0].data
      .items.create as Array<{
      description: string;
      revenue_group_id: number | null;
      revenue_group_name: string | null;
    }>;
    expect(created.find((item) => item.description === 'cat')).toMatchObject({
      revenue_group_id: 7,
      revenue_group_name: 'Teile 20%',
    });
    expect(created.find((item) => item.description === 'free')).toMatchObject({
      revenue_group_id: 9,
      revenue_group_name: 'Sonstiges 20%',
    });
  });

  it.each([
    { name: 'free line before a catalog line', freeFirst: true },
    { name: 'free line after a catalog line', freeFirst: false },
  ])(
    'carries a free line (catalog_item_id null) into the invoice draft: $name (AUT-1623)',
    async ({ freeFirst }) => {
      const line = (
        id: string,
        catalogItemId: string | null,
        description: string,
        price: number,
      ) => ({
        id,
        tenant_id: 'tenant-1',
        sales_order_id: 'so-1',
        catalog_item_id: catalogItemId,
        catalog_item: null,
        picked_quantity: '0',
        reserved_quantity: '0',
        below_cost: false,
        replaces_item_no: null,
        replacement_list_price: null,
        gross_unit_price: null,
        line_kind: null,
        linked_line_id: null,
        core_charge_unit_net: null,
        core_charge_removed: false,
        deposit_unit_net: null,
        returned_core_quantity: null,
        starter_battery: false,
        is_labor: false,
        description,
        quantity: new Prisma.Decimal(1),
        unit_price: new Prisma.Decimal(price),
        tax_rate: new Prisma.Decimal(20),
        line_discount_type: null,
        line_discount_value: null,
        price_source: null,
        price_group_code: null,
        price_rule_id: null,
        price_rule_name: null,
        priced_at: null,
        total: new Prisma.Decimal(price),
        position: 0,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      const free = line('item-free', null, 'Altbatterie Pfand', 15);
      const catalog = line('item-cat', 'cat-1', 'Brake pads', 10);
      jest.spyOn(service, 'findOne').mockResolvedValue(
        foundSalesOrder({
          items: freeFirst ? [free, catalog] : [catalog, free],
        }),
      );
      const invoiceTransaction = {
        site: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ id: 'site-1', legal_entity_id: 'le-1' }),
        },
        ...revenueGroupDb,
        salesOrder: {
          findFirst: jest.fn().mockImplementation(readLockedOrder),
          findFirstOrThrow: jest.fn().mockImplementation(withoutCreditLimit),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        invoice: {
          create: jest.fn().mockResolvedValue({ id: 'inv-1', status: 'DRAFT' }),
        },
      };
      mockPrisma.$transaction.mockImplementation(async (callback: unknown) =>
        (callback as (tx: typeof invoiceTransaction) => Promise<unknown>)(
          invoiceTransaction,
        ),
      );

      await service.createInvoiceFromOrder('so-1');

      const data = invoiceTransaction.invoice.create.mock.calls[0][0].data;
      expect(data.items.create).toHaveLength(2);
      expect(data.items.create).toContainEqual(
        expect.objectContaining({
          catalog_item_id: null,
          description: 'Altbatterie Pfand',
          unit_price: new Prisma.Decimal(15),
          line_total: new Prisma.Decimal(15),
        }),
      );
      expect(data).toEqual(
        expect.objectContaining({
          total_net: new Prisma.Decimal('25'),
          total_tax: new Prisma.Decimal('5'),
          total_gross: new Prisma.Decimal('30'),
        }),
      );
    },
  );

  it('deletes a draft or an open quote without invoice, after releasing its picks', async () => {
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );
    transactionContext.salesOrder.findFirst.mockResolvedValue({ id: 'so-1' });
    transactionContext.salesOrder.deleteMany.mockResolvedValue({ count: 1 });

    await expect(service.remove('so-1')).resolves.toEqual({ id: 'so-1' });
    expect(mockSalesPicks.releaseForOrder).toHaveBeenCalledWith(
      transactionContext,
      'so-1',
    );
    expect(transactionContext.salesOrder.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 'so-1',
        tenant_id: 'tenant-1',
        status: { in: [SalesOrderStatus.DRAFT, SalesOrderStatus.QUOTE] },
        invoice: null,
      },
    });
  });

  it('blocks delete when atomic condition does not match', async () => {
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );
    transactionContext.salesOrder.findFirst.mockResolvedValue(null);
    await expect(service.remove('so-1')).rejects.toThrow(BadRequestException);
    expect(mockSalesPicks.releaseForOrder).not.toHaveBeenCalled();
    expect(transactionContext.salesOrder.deleteMany).not.toHaveBeenCalled();
  });

  it('replaces items and recalculates total when update payload includes items', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(foundSalesOrder());

    mockPrisma.catalogItem.count.mockResolvedValue(1);
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(30),
      items: [],
    });
    transactionContext.salesOrderItem.aggregate.mockResolvedValueOnce({
      _sum: { total: new Prisma.Decimal(30) },
    });
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', {
      items: [
        {
          catalog_item_id: 'item-1',
          description: 'Oil Filter',
          quantity: 3,
          unit_price: 10,
          tax_rate: 20,
        },
      ],
    });

    expect(transactionContext.salesOrderItem.aggregate).toHaveBeenCalledWith({
      where: { sales_order_id: 'so-1', tenant_id: 'tenant-1' },
      _sum: { total: true },
    });
    expect(transactionContext.salesOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'so-1', tenant_id: 'tenant-1' },
      data: { total_amount: new Prisma.Decimal(30) },
    });
    expect(transactionContext.salesOrderItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          sales_order_id: 'so-1',
          catalog_item_id: 'item-1',
        }),
      ],
    });
  });

  it('guards sales-order status transitions with expected-from status', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(20),
      items: [],
    });
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.CONFIRMED,
      items: [],
    });
    mockPrisma.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', { status: SalesOrderStatus.CONFIRMED });

    expect(transactionContext.salesOrder.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'so-1',
          tenant_id: 'tenant-1',
          site_id: 'site-1',
          status: SalesOrderStatus.DRAFT,
        },
        data: expect.objectContaining({
          status: SalesOrderStatus.CONFIRMED,
        }),
      }),
    );
  });

  it('returns 409 when a sales-order status transition is stale', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(20),
      items: [],
    });
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 0 });
    mockPrisma.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await expect(
      service.update('so-1', { status: SalesOrderStatus.CONFIRMED }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('AUT-3357: a notes edit locks the site before it touches the order row', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(20),
      items: [],
    });
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      items: [],
    });
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', { notes: 'Call customer' });

    const [siteLock] = transactionContext.$queryRaw.mock.calls;
    expect((siteLock[0] as string[]).join('')).toContain('FROM sites');
    expect(
      transactionContext.$queryRaw.mock.invocationCallOrder[0],
    ).toBeLessThan(
      transactionContext.salesOrder.updateMany.mock.invocationCallOrder[0],
    );
  });

  it('does not write status on field-only sales order updates', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(20),
      items: [],
    });
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      items: [],
    });
    mockPrisma.$queryRaw.mockResolvedValue([{ id: 'site-1', is_active: true }]);
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', { notes: 'Call customer' });

    for (const [args] of transactionContext.salesOrder.updateMany.mock.calls) {
      expect(args.where).toMatchObject({ id: 'so-1', tenant_id: 'tenant-1' });
      expect(args.data).not.toHaveProperty('status');
      expect(args.data).not.toHaveProperty('total_amount');
    }
    expect(transactionContext.salesOrderItem.aggregate).not.toHaveBeenCalled();
  });

  it.each([
    ['is gone', null, NotFoundException],
    ['moved to another site', { site_id: 'site-2' }, ConflictException],
    [
      'was invoiced meanwhile',
      { site_id: 'site-1', status: SalesOrderStatus.INVOICED },
      ConflictException,
    ],
    [
      'was handed over meanwhile',
      { site_id: 'site-1', status: SalesOrderStatus.DELIVERED },
      ConflictException,
    ],
  ])(
    'writes no content when the locked order %s',
    async (_case, lockedRow, error) => {
      jest.spyOn(service, 'findOne').mockResolvedValue(foundSalesOrder());
      transactionContext.salesOrder.findFirst.mockResolvedValueOnce(lockedRow);
      mockPrisma.$transaction.mockImplementation(async (callback: any) =>
        callback(transactionContext),
      );

      await expect(
        service.update('so-1', { items: [] }),
      ).rejects.toBeInstanceOf(error);
      // Only the row lock was written.
      expect(transactionContext.salesOrder.updateMany).toHaveBeenCalledTimes(1);
      expect(
        transactionContext.salesOrderItem.deleteMany,
      ).not.toHaveBeenCalled();
    },
  );

  it('compares the loaded version in the row lock and in no later write (AUT-3355)', async () => {
    const updatedAt = new Date();
    jest
      .spyOn(service, 'findOne')
      .mockResolvedValue(foundSalesOrder({ updatedAt }));
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      items: [],
    });
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', {
      notes: 'Call customer',
      expectedUpdatedAt: updatedAt.toISOString(),
    });

    const [[lock], ...writes] =
      transactionContext.salesOrder.updateMany.mock.calls;
    expect(lock.where).toEqual({
      id: 'so-1',
      tenant_id: 'tenant-1',
      updatedAt,
    });
    expect(writes).toHaveLength(1);
    expect(writes[0][0].where).not.toHaveProperty('updatedAt');
  });

  it('rejects sales-order status skips that are not adjacent transitions', async () => {
    mockPrisma.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      status: SalesOrderStatus.DRAFT,
      total_amount: new Prisma.Decimal(20),
      items: [],
    });

    await expect(
      service.update('so-1', { status: SalesOrderStatus.INVOICED }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it('stores a replacement item without catalog_item_id as a free line', async () => {
    jest.spyOn(service, 'findOne').mockResolvedValue(foundSalesOrder());
    transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
    transactionContext.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      site_id: 'site-1',
      total_amount: new Prisma.Decimal(15),
      items: [],
    });
    mockPrisma.$transaction.mockImplementation(async (callback: any) =>
      callback(transactionContext),
    );

    await service.update('so-1', {
      items: [
        {
          description: 'Altbatterie Pfand',
          quantity: 1,
          unit_price: 15,
          tax_rate: 20,
        },
      ],
    });

    expect(mockPrisma.catalogItem.count).not.toHaveBeenCalled();
    expect(transactionContext.salesOrderItem.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          sales_order_id: 'so-1',
          catalog_item_id: null,
          description: 'Altbatterie Pfand',
        }),
      ],
    });
  });

  describe('guarded retargeting', () => {
    it('retargets sales order when in DRAFT and caller has target site membership', async () => {
      mockPrisma.salesOrder.findFirst.mockResolvedValue({
        id: 'so-1',
        site_id: 'site-1',
        status: SalesOrderStatus.DRAFT,
        total_amount: new Prisma.Decimal(20),
        items: [],
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user-internal-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue({ id: 'sm-2' });

      transactionContext.$queryRaw.mockResolvedValueOnce([
        { id: 'site-1', is_active: true },
        { id: 'site-2', is_active: true },
      ]);
      transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
      // Lock read: still on the old site.
      transactionContext.salesOrder.findFirst.mockResolvedValueOnce({
        site_id: 'site-1',
        status: SalesOrderStatus.DRAFT,
      });
      transactionContext.salesOrder.findFirst.mockResolvedValue({
        id: 'so-1',
        site_id: 'site-2',
        status: SalesOrderStatus.DRAFT,
        items: [],
      });
      mockPrisma.$transaction.mockImplementation(async (callback: any) =>
        callback(transactionContext),
      );

      const result = await service.update('so-1', {
        siteId: 'site-2',
        expectedSiteId: 'site-1',
      });

      expect(transactionContext.salesOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'so-1',
            tenant_id: 'tenant-1',
            site_id: 'site-1',
            status: SalesOrderStatus.DRAFT,
          }),
          data: expect.objectContaining({
            site_id: 'site-2',
          }),
        }),
      );
      expect(transactionContext.salesOrder.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: 'so-1',
            tenant_id: 'tenant-1',
            site_id: 'site-2',
          },
        }),
      );
      expect(result.site_id).toBe('site-2');
      // AUT-4908: also without lines in the request, the core lines are read to follow the new site.
      expect(transactionContext.salesOrderItem.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', sales_order_id: 'so-1' },
        }),
      );
    });

    it('rejects retargeting if sales order is not in DRAFT status with 422', async () => {
      mockPrisma.salesOrder.findFirst.mockResolvedValue({
        id: 'so-1',
        site_id: 'site-1',
        status: SalesOrderStatus.CONFIRMED,
        total_amount: new Prisma.Decimal(20),
        items: [],
      });

      await expect(
        service.update('so-1', { siteId: 'site-2' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects retargeting if caller lacks active target site membership with 422', async () => {
      mockPrisma.salesOrder.findFirst.mockResolvedValue({
        id: 'so-1',
        site_id: 'site-1',
        status: SalesOrderStatus.DRAFT,
        total_amount: new Prisma.Decimal(20),
        items: [],
      });
      mockPrisma.user.findUnique.mockResolvedValue({ id: 'user-internal-1' });
      mockPrisma.tenantMember.findFirst.mockResolvedValue({ id: 'tm-1' });
      mockPrisma.siteMembership.findFirst.mockResolvedValue(null);

      await expect(
        service.update('so-1', { siteId: 'site-2' }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('rejects retargeting with 409 if expectedSiteId does not match current site', async () => {
      mockPrisma.salesOrder.findFirst.mockResolvedValue({
        id: 'so-1',
        site_id: 'site-1',
        status: SalesOrderStatus.DRAFT,
        total_amount: new Prisma.Decimal(20),
        items: [],
      });

      await expect(
        service.update('so-1', {
          siteId: 'site-2',
          expectedSiteId: 'site-other',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe("customer's order number (AUT-4910)", () => {
    const save = async (
      stored: Partial<FoundSalesOrder>,
      dto: Parameters<SalesOrderService['update']>[1],
    ) => {
      const order = foundSalesOrder(stored);
      jest.spyOn(service, 'findOne').mockResolvedValue(order);
      mockPrisma.customer.findFirst.mockImplementation(async ({ where }) => ({
        id: where.id,
        block_level: 'NONE',
        block_reason: null,
      }));
      transactionContext.salesOrder.updateMany.mockResolvedValue({ count: 1 });
      transactionContext.salesOrder.findFirst.mockResolvedValue(order);
      mockPrisma.$transaction.mockImplementation(async (callback: any) =>
        callback(transactionContext),
      );
      await service.update('so-1', dto);
      return transactionContext.salesOrder.updateMany.mock.calls.map(
        ([args]) => args.data,
      );
    };

    it('is stored trimmed after delivery', async () => {
      const writes = await save(
        { status: SalesOrderStatus.DELIVERED },
        { payerOrderNumber: '  PO-1 ' },
      );

      expect(writes).toContainEqual(
        expect.objectContaining({ payer_order_number: 'PO-1' }),
      );
    });

    it.each([
      ['the order is invoiced', { status: SalesOrderStatus.INVOICED }],
      [
        'its invoice is issued',
        {
          status: SalesOrderStatus.DELIVERED,
          invoice: {
            id: 'inv-1',
            invoice_number: 'RE-1',
            draft_number: 'E-2026-1',
            status: InvoiceStatus.FINALIZED,
          },
        },
      ],
    ])('is refused with 409 once %s', async (_name, stored) => {
      await expect(
        save(stored, { payerOrderNumber: 'PO-2' }),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'SALES_ORDER_NUMBER_LOCKED' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      [
        'is cleared when another recipient gets the bill',
        { billToCustomerId: 'company-1' },
        null,
      ],
      [
        'takes the one sent with the new recipient',
        { billToCustomerId: 'company-1', payerOrderNumber: 'PO-9' },
        'PO-9',
      ],
      ['stays on a notes edit', { notes: 'Hinweis' }, undefined],
    ])('%s', async (_name, dto, stored) => {
      const writes = await save({ payer_order_number: 'PO-1' }, dto);

      const fields = writes.find((data) => 'payer_order_number' in data);
      expect(fields?.payer_order_number).toBe(stored);
    });
  });

  describe('customer block (AUT-3361)', () => {
    const blocked = (block_level: 'ALL' | 'INVOICING') => ({
      id: 'cust-2',
      block_level,
      block_reason: 'Zahlungsverzug',
    });

    beforeEach(() => {
      transactionContext.$queryRaw.mockResolvedValue([
        { id: 'site-1', is_active: true },
      ]);
      transactionContext.financeSettings.update.mockResolvedValue({
        sales_order_prefix: 'SO-',
        next_sales_order_number: 1002,
      });
      transactionContext.salesOrder.create.mockResolvedValue({
        id: 'so-new',
        items: [],
      });
      mockPrisma.$transaction.mockImplementation(async (callback: any) =>
        callback(transactionContext),
      );
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'user-1',
        role: 'ADVISOR',
      });
    });

    const create = (extra: object = {}) =>
      service.create({ customer_id: 'cust-2', items: [], ...extra });

    it('rejects a new order for a fully blocked customer with CUSTOMER_BLOCKED_ORDERS', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue(blocked('ALL'));

      await expect(create()).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BLOCKED_ORDERS' },
      });
      expect(transactionContext.salesOrder.create).not.toHaveBeenCalled();
      expect(mockPrisma.customer.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'cust-2', tenant_id: 'tenant-1' },
        }),
      );
    });

    it('creates the order for a customer blocked for invoicing only', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue(blocked('INVOICING'));

      await expect(create()).resolves.toMatchObject({ id: 'so-new' });
      expect(mockAudit.recordTenantMutation).not.toHaveBeenCalled();
    });

    it('refuses an override by anyone but an OWNER', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue(blocked('ALL'));

      await expect(
        create({ overrideCustomerBlock: true, blockOverrideReason: 'Kulanz' }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BLOCK_OVERRIDE_FORBIDDEN' },
      });
    });

    it('lets an OWNER override with a reason and audits it in the order transaction', async () => {
      mockPrisma.customer.findFirst.mockResolvedValue(blocked('ALL'));
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'owner-1',
        role: 'OWNER',
      });

      await create({
        overrideCustomerBlock: true,
        blockOverrideReason: 'Kulanz',
      });

      expect(mockAudit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'SalesOrder',
          entityId: 'so-new',
          action: 'CREATE',
          actorUserId: 'owner-1',
          after: expect.objectContaining({ override_reason: 'Kulanz' }),
        }),
        transactionContext,
      );
    });

    it('rejects moving an order to a fully blocked customer', async () => {
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue(foundSalesOrder({ customer_id: 'cust-1' }));
      mockPrisma.customer.findFirst.mockResolvedValue(blocked('ALL'));

      await expect(
        service.update('so-1', { customer_id: 'cust-2' }),
      ).rejects.toMatchObject({
        response: { code: 'CUSTOMER_BLOCKED_ORDERS' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
  });
});
