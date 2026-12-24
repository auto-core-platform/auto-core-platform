import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import {
  assertNoCustomerErasureBlockers,
  collectCustomerErasureBlockers,
  type ErasureBlockerPrismaClient,
} from './customer-erasure-blockers.js';

function createMockClient(
  overrides: Partial<{
    invoices: unknown[];
    legacyDocuments: unknown[];
    vehicles: unknown[];
    workshopOrders: unknown[];
    salesOrders: unknown[];
    vehicleSales: unknown[];
    warrantyClaims: unknown[];
    tyreSets: unknown[];
    loanerBookings: unknown[];
  }> = {},
): ErasureBlockerPrismaClient {
  return {
    invoice: {
      findMany: jest.fn().mockResolvedValue(overrides.invoices ?? []),
    },
    legacyDocument: {
      findMany: jest.fn().mockResolvedValue(overrides.legacyDocuments ?? []),
    },
    vehicle: {
      findMany: jest.fn().mockResolvedValue(overrides.vehicles ?? []),
    },
    workshopOrder: {
      findMany: jest.fn().mockResolvedValue(overrides.workshopOrders ?? []),
    },
    salesOrder: {
      findMany: jest.fn().mockResolvedValue(overrides.salesOrders ?? []),
    },
    vehicleSale: {
      findMany: jest.fn().mockResolvedValue(overrides.vehicleSales ?? []),
    },
    warrantyClaim: {
      findMany: jest.fn().mockResolvedValue(overrides.warrantyClaims ?? []),
    },
    tyreSet: {
      findMany: jest.fn().mockResolvedValue(overrides.tyreSets ?? []),
    },
    loanerBooking: {
      findMany: jest.fn().mockResolvedValue(overrides.loanerBookings ?? []),
    },
  } as unknown as ErasureBlockerPrismaClient;
}

describe('collectCustomerErasureBlockers (AUT-2819)', () => {
  const tenantId = 'tenant-1';
  const customerId = 'cust-1';

  it('returns unblocked when all invoices are paid and no open orders or legacy items exist', async () => {
    const client = createMockClient({
      invoices: [
        {
          id: 'inv-paid',
          invoice_number: 'RE-2026-0001',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('500.00'),
          credit_notes: [],
          payments: [
            {
              id: 'pay-1',
              status: PaymentStatus.SETTLED,
              amount: new Prisma.Decimal('500.00'),
            },
          ],
        },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.blocked).toBe(false);
    expect(summary.totalCount).toBe(0);
    expect(summary.totalAmount).toBe('0.00');
    expect(summary.items).toEqual([]);
  });

  it('collects open invoices, legacy open items, open credits, workshop/sales orders, and warranty claims with exact count and sum', async () => {
    const client = createMockClient({
      invoices: [
        {
          id: 'inv-1',
          invoice_number: 'RE-2026-0010',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('15759.36'),
          credit_notes: [],
          payments: [],
        },
        {
          id: 'inv-credit',
          invoice_number: 'RE-2026-0011',
          draft_number: null,
          currency: 'EUR',
          total_gross: new Prisma.Decimal('100.00'),
          credit_notes: [],
          payments: [
            {
              id: 'pay-over',
              status: PaymentStatus.SETTLED,
              amount: new Prisma.Decimal('150.00'),
            },
          ],
        },
      ],
      legacyDocuments: [
        {
          id: 'leg-1',
          doc_no: 'ALT-2025-1',
          remaining_amount: new Prisma.Decimal('475.00'),
          currency: 'EUR',
        },
      ],
      vehicles: [
        {
          id: 'veh-1',
          plate: 'W-123AB',
          vin: null,
          reservation_deposit: new Prisma.Decimal('200.00'),
        },
      ],
      workshopOrders: [{ id: 'wo-1', order_number: 'WO-2026-0062' }],
      salesOrders: [{ id: 'so-1', order_number: 'SO-2026-0003' }],
      vehicleSales: [{ id: 'vs-1', sale_number: 'VS-2026-0001' }],
      warrantyClaims: [
        { id: 'wc-1', workshop_order: { order_number: 'WO-2026-0040' } },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.blocked).toBe(true);
    expect(summary.totalCount).toBe(8);
    // 15759.36 (open invoice) + 50.00 (credit) + 475.00 (legacy) + 200.00 (deposit) = 16484.36
    expect(summary.totalAmount).toBe('16484.36');
    expect(summary.countsByCategory).toEqual({
      OPEN_INVOICE: 1,
      OPEN_CREDIT: 2,
      OPEN_LEGACY_ITEM: 1,
      OPEN_WORKSHOP_ORDER: 1,
      OPEN_SALES_ORDER: 2,
      OPEN_WARRANTY_CLAIM: 1,
    });
  });

  it('scopes every blocker query to tenant_id', async () => {
    const client = createMockClient();

    await collectCustomerErasureBlockers(client, tenantId, customerId);

    expect(client.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: tenantId,
          customer_id: customerId,
          status: { not: InvoiceStatus.CANCELLED },
        }),
      }),
    );
    expect(client.legacyDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.warrantyClaim.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.vehicle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
    expect(client.vehicleSale.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: tenantId }),
      }),
    );
  });

  it('blocks on a draft invoice without adding an amount', async () => {
    const client = createMockClient({
      invoices: [
        {
          id: 'inv-draft',
          invoice_number: null,
          draft_number: 'RE-D-7',
          currency: 'EUR',
          status: InvoiceStatus.DRAFT,
          total_gross: new Prisma.Decimal('90.00'),
          credit_notes: [],
          payments: [],
        },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.items).toEqual([
      {
        category: 'OPEN_INVOICE',
        id: 'inv-draft',
        reference: 'RE-D-7',
        amount: null,
        currency: null,
      },
    ]);
    expect(summary.totalAmount).toBe('0.00');
  });

  it('reads only the current legacy open items and reports a negative balance as credit', async () => {
    const client = createMockClient({
      legacyDocuments: [
        {
          id: 'leg-credit',
          doc_no: 'ALT-G-1',
          remaining_amount: new Prisma.Decimal('-30.50'),
          currency: 'EUR',
        },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.items).toEqual([
      expect.objectContaining({ category: 'OPEN_CREDIT', amount: '30.50' }),
    ]);
    expect(client.legacyDocument.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          doc_type: 'OPEN_ITEM',
          superseded_by_run_id: null,
          migration_run: { status: 'APPLIED' },
        }),
      }),
    );
  });

  const line = (cost_bearer: string | null, unit_price = '10.00') => ({
    cost_bearer,
    unit_price: new Prisma.Decimal(unit_price),
    part_execution_status: null,
  });
  const completed = (tasks: unknown[]) => ({
    id: 'wo-done',
    order_number: 'WO-2026-0100',
    status: 'COMPLETED',
    invoices: [] as unknown[],
    tasks,
  });

  it.each([
    ['internal on the line', 'CUSTOMER', [line('INTERNAL')], 0],
    ['internal on the task', 'INTERNAL', [line(null)], 0],
    ['a customer line on an internal task', 'INTERNAL', [line('CUSTOMER')], 1],
    ['mixed lines', 'CUSTOMER', [line('INTERNAL'), line(null)], 1],
    ['free lines only', 'CUSTOMER', [line(null, '0.00')], 0],
  ])(
    'judges completed uninvoiced work by its billable lines: %s',
    async (_name, cost_bearer, line_items, expected) => {
      const client = createMockClient({
        workshopOrders: [completed([{ cost_bearer, line_items }])],
      });

      const summary = await collectCustomerErasureBlockers(
        client,
        tenantId,
        customerId,
      );

      expect(summary.totalCount).toBe(expected);
    },
  );

  it.each([
    [
      'the draft of another bearer covers nothing',
      [{ status: 'DRAFT', cost_bearer: 'WARRANTY' }],
      [line('WARRANTY'), line('CUSTOMER')],
      1,
    ],
    [
      'an issued invoice of another bearer does not cover the customer',
      [{ status: 'ISSUED', cost_bearer: 'WARRANTY' }],
      [line('WARRANTY'), line('CUSTOMER')],
      1,
    ],
    [
      'every billable bearer is invoiced',
      [
        { status: 'PAID', cost_bearer: 'CUSTOMER' },
        { status: 'ISSUED', cost_bearer: 'WARRANTY' },
      ],
      [line('WARRANTY'), line('CUSTOMER')],
      0,
    ],
  ])(
    'judges completed work by the invoiced bearers: %s',
    async (_name, invoices, lines, expected) => {
      const client = createMockClient({
        workshopOrders: [
          {
            ...completed([{ cost_bearer: 'CUSTOMER', line_items: lines }]),
            invoices,
          },
        ],
      });

      const summary = await collectCustomerErasureBlockers(
        client,
        tenantId,
        customerId,
      );

      expect(summary.totalCount).toBe(expected);
    },
  );

  it('blocks on completed work that no invoice covers yet', async () => {
    const client = createMockClient();

    await collectCustomerErasureBlockers(client, tenantId, customerId);

    const workshopCalls = jest.mocked(client.workshopOrder.findMany).mock.calls;
    expect(JSON.stringify(workshopCalls)).toContain(
      '"status":"COMPLETED","purpose":"CUSTOMER_REPAIR"}',
    );
    const salesCalls = jest.mocked(client.salesOrder.findMany).mock.calls;
    expect(JSON.stringify(salesCalls)).toContain(
      '"status":"COMPLETED","invoice":null',
    );
  });
});

describe('erasure blockers with stored tyre sets and loaners (AUT-2819, AUT-4169, AUT-3987)', () => {
  const tyreSet = {
    id: 'set-1',
    number: 'TS-000001',
    site_id: 'site-1',
    site: { name: 'Zentrale' },
  };
  const loaner = (status: 'HANDED_OVER' | 'RESERVED') => ({
    id: `loan-${status}`,
    status,
    planned_from: new Date('2026-12-01T08:00:00.000Z'),
    loaner_vehicle: {
      display_name: 'Pool Octavia',
      vehicle: { plate: 'W-LEIH1' },
    },
  });
  const order = { id: 'wo-1', order_number: 'WO-2026-0062' };
  const refusal = (client: ErasureBlockerPrismaClient) =>
    assertNoCustomerErasureBlockers(client, 'tenant-1', 'cust-1');

  it('lists orders, stored sets with their page and loaners out together', async () => {
    const summary = await collectCustomerErasureBlockers(
      createMockClient({
        workshopOrders: [order],
        tyreSets: [tyreSet],
        loanerBookings: [loaner('HANDED_OVER'), loaner('RESERVED')],
      }),
      'tenant-1',
      'cust-1',
    );

    expect(summary.countsByCategory).toEqual({
      OPEN_WORKSHOP_ORDER: 1,
      STORED_TYRE_SET: 1,
      LOANER_OUT: 1,
    });
    expect(
      summary.items.find((item) => item.category === 'STORED_TYRE_SET'),
    ).toMatchObject({
      reference: 'TS-000001',
      tyreSet: {
        href: '/workshop/tyre-storage/set-1',
        siteName: 'Zentrale',
      },
    });
  });

  it.each([
    [
      'only tyre sets: names them',
      { tyreSets: [tyreSet] },
      { code: 'CUSTOMER_ERASE_TYRE_SETS_STORED', numbers: 'TS-000001' },
    ],
    [
      'only a loaner: names it',
      { loanerBookings: [loaner('HANDED_OVER')] },
      { code: 'CUSTOMER_ERASE_LOANER_OUT', plates: 'W-LEIH1' },
    ],
    [
      'an order and a tyre set: one refusal that counts both',
      { workshopOrders: [order], tyreSets: [tyreSet] },
      { code: 'CUSTOMER_ERASURE_BLOCKED', count: 2 },
    ],
    [
      'a tyre set and a loaner: one refusal that counts both',
      { tyreSets: [tyreSet], loanerBookings: [loaner('HANDED_OVER')] },
      { code: 'CUSTOMER_ERASURE_BLOCKED', count: 2 },
    ],
  ])('refuses with %s', async (_name, rows, response) => {
    await expect(refusal(createMockClient(rows))).rejects.toMatchObject({
      response,
    });
  });

  it('does not refuse for a mere reservation, which only needs a confirmation', async () => {
    await expect(
      refusal(createMockClient({ loanerBookings: [loaner('RESERVED')] })),
    ).resolves.toBeUndefined();
  });
});
