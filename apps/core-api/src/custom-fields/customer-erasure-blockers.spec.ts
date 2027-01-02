import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import { buildOpenLoanerFeeWhere } from '../loaner-vehicles/loaner-fee.helpers.js';
import {
  assertNoCustomerErasureBlockers,
  collectCustomerErasureBlockers,
  type ErasureBlockerPrismaClient,
} from './customer-erasure-blockers.js';

function createMockClient(
  overrides: Partial<{
    invoices: unknown[];
    legacyDocuments: unknown[];
    keptDeposits: unknown[];
    vehicles: unknown[];
    workshopOrders: unknown[];
    salesOrders: unknown[];
    vehicleSales: unknown[];
    warrantyClaims: unknown[];
    tyreSets: unknown[];
    loanerBookings: unknown[];
    openLoanerFees: unknown[];
    splitInvoicing: boolean;
  }> = {},
): ErasureBlockerPrismaClient {
  return {
    invoice: {
      findMany: vi.fn().mockResolvedValue(overrides.invoices ?? []),
    },
    legacyDocument: {
      findMany: vi.fn().mockResolvedValue(overrides.legacyDocuments ?? []),
    },
    customerAdvance: { findMany: vi.fn().mockResolvedValue([]) },
    vehicleDeposit: {
      findFirst: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue(overrides.keptDeposits ?? []),
    },
    vehicle: {
      findMany: vi.fn().mockResolvedValue(overrides.vehicles ?? []),
    },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue(overrides.workshopOrders ?? []),
    },
    salesOrder: {
      findMany: vi.fn().mockResolvedValue(overrides.salesOrders ?? []),
    },
    vehicleOrder: {
      findMany: vi.fn().mockResolvedValue([]),
    },
    vehicleSale: {
      findMany: vi.fn().mockResolvedValue(overrides.vehicleSales ?? []),
    },
    warrantyClaim: {
      findMany: vi.fn().mockResolvedValue(overrides.warrantyClaims ?? []),
    },
    tyreSet: {
      findMany: vi.fn().mockResolvedValue(overrides.tyreSets ?? []),
    },
    loanerBooking: {
      // Only the query for open costs carries an AND.
      findMany: vi.fn(({ where }: { where: { AND?: unknown } }) =>
        Promise.resolve(
          (where.AND ? overrides.openLoanerFees : overrides.loanerBookings) ??
            [],
        ),
      ),
    },
    financeSettings: {
      findFirst: vi.fn().mockResolvedValue({
        split_invoicing_enabled: overrides.splitInvoicing ?? false,
      }),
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
    // Owed by the customer: 15759.36 (open invoice) + 475.00 (legacy).
    expect(summary.totalAmount).toBe('16234.36');
    // Owed to the customer: 50.00 (overpaid) + 200.00 (deposit).
    expect(summary.totalCredit).toBe('250.00');
    expect(summary.countsByCategory).toEqual({
      OPEN_INVOICE: 1,
      OPEN_CREDIT: 2,
      OPEN_LEGACY_ITEM: 1,
      OPEN_WORKSHOP_ORDER: 1,
      OPEN_SALES_ORDER: 2,
      OPEN_WARRANTY_CLAIM: 1,
    });
  });

  it('blocks on a deposit kept as customer credit (AUT-4444)', async () => {
    const client = createMockClient({
      keptDeposits: [{ id: 'd1', amount: new Prisma.Decimal(300) }],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary).toMatchObject({ blocked: true, totalCredit: '300.00' });
    expect(client.vehicleDeposit.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: tenantId,
          customer_id: customerId,
          status: 'CUSTOMER_CREDIT',
        },
      }),
    );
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

  it('leaves the hidden order of a free invoice out of the open orders (AUT-3333)', async () => {
    const client = createMockClient();

    await collectCustomerErasureBlockers(client, tenantId, customerId);

    expect(client.salesOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ invoice_only: false }),
      }),
    );
  });

  const paidInvoice = (rest: object) => ({
    id: 'inv-skonto',
    invoice_number: 'RE-2026-0020',
    draft_number: null,
    currency: 'EUR',
    total_gross: new Prisma.Decimal('100.00'),
    credit_notes: [],
    payments: [
      {
        id: 'pay-1',
        status: PaymentStatus.SETTLED,
        amount: new Prisma.Decimal('98.00'),
      },
    ],
    ...rest,
  });
  const writeOff = (reversed_on: Date | null) => ({
    payment_id: 'pay-1',
    amount: new Prisma.Decimal('2.00'),
    reversed_on,
  });

  it.each([
    ['settled by payment and write-off', [writeOff(null)], []],
    [
      'open again after the write-off was reversed',
      [writeOff(new Date('2026-12-20'))],
      [expect.objectContaining({ category: 'OPEN_INVOICE', amount: '2.00' })],
    ],
  ])('judges an invoice %s (AUT-2915)', async (_name, write_offs, items) => {
    const client = createMockClient({
      invoices: [paidInvoice({ write_offs })],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      tenantId,
      customerId,
    );

    expect(summary.items).toEqual(items);
    expect(client.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          write_offs: expect.objectContaining({
            where: { tenant_id: tenantId, reversed_on: null },
          }),
        }),
      }),
    );
  });

  it('keeps another currency out of the EUR sums but in the list', async () => {
    const summary = await collectCustomerErasureBlockers(
      createMockClient({
        legacyDocuments: [
          {
            id: 'leg-chf',
            doc_no: 'ALT-CH-1',
            remaining_amount: new Prisma.Decimal('80.00'),
            currency: 'CHF',
          },
        ],
      }),
      tenantId,
      customerId,
    );

    expect(summary.totalAmount).toBe('0.00');
    expect(summary.items).toEqual([
      expect.objectContaining({
        amount: '80.00',
        currency: 'CHF',
        legacy: true,
      }),
    ]);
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

  const line = (
    id: string,
    cost_bearer: string | null = null,
    rest: object = {},
  ) => ({
    id,
    description: id,
    cost_bearer,
    quantity: new Prisma.Decimal(1),
    unit_price: new Prisma.Decimal('10.00'),
    gross_unit_price: null,
    customer_share_pct: null,
    part_execution_status: null,
    ...rest,
  });
  const issued = (lineIds: string[], rest: object = {}) => ({
    id: `inv-${lineIds.join('-')}`,
    status: 'ISSUED',
    cost_bearer: 'CUSTOMER',
    billing_round: 0,
    fully_credited_at: null,
    items: lineIds.map((id) => ({ workshop_task_line_item_id: id })),
    ...rest,
  });
  const credited = { fully_credited_at: new Date('2026-12-20') };
  const free = { unit_price: new Prisma.Decimal('0.00') };
  const goodwill = { customer_share_pct: new Prisma.Decimal(50) };

  type CompletedCase = {
    name: string;
    lines: unknown[];
    invoices?: unknown[];
    round?: number;
    task?: string;
    split?: boolean;
    blocked: boolean;
  };
  const cases: CompletedCase[] = [
    { name: 'nothing billed yet', lines: [line('a')], blocked: true },
    { name: 'free lines only', lines: [line('a', null, free)], blocked: false },
    {
      name: 'a cancelled part only',
      lines: [line('a', null, { part_execution_status: 'CANCELLED' })],
      blocked: false,
    },
    {
      name: 'every line on an issued invoice',
      lines: [line('a'), line('b')],
      invoices: [issued(['a', 'b'])],
      blocked: false,
    },
    {
      name: 'a fully credited invoice that has to be billed again (AUT-4049)',
      lines: [line('a')],
      invoices: [issued(['a'], credited)],
      round: 1,
      blocked: true,
    },
    {
      name: 'a credited invoice that was billed again',
      lines: [line('a')],
      invoices: [issued(['a'], credited), issued(['a'], { billing_round: 1 })],
      round: 1,
      blocked: false,
    },
    {
      name: 'an unbilled supplementary line for the invoiced bearer (AUT-4049)',
      lines: [line('a'), line('b')],
      invoices: [issued(['a'])],
      round: 1,
      blocked: true,
    },
    {
      name: 'a draft or cancelled invoice bills nothing',
      lines: [line('a')],
      invoices: [
        issued(['a'], { status: 'DRAFT' }),
        issued(['a'], { status: 'CANCELLED' }),
      ],
      blocked: true,
    },
    {
      name: 'without split invoicing one invoice carries every bearer',
      lines: [line('a'), line('b', 'WARRANTY')],
      invoices: [issued(['a', 'b'])],
      blocked: false,
    },
    {
      name: 'without split invoicing an internal line is billed as well',
      lines: [line('a', 'INTERNAL')],
      blocked: true,
    },
    {
      name: 'split: internal on the line',
      lines: [line('a', 'INTERNAL')],
      split: true,
      blocked: false,
    },
    {
      name: 'split: internal on the task',
      lines: [line('a')],
      task: 'INTERNAL',
      split: true,
      blocked: false,
    },
    {
      name: 'split: a customer line on an internal task',
      lines: [line('a', 'CUSTOMER')],
      task: 'INTERNAL',
      split: true,
      blocked: true,
    },
    {
      name: 'split: an issued invoice of another bearer does not cover the customer',
      lines: [line('w', 'WARRANTY'), line('a')],
      invoices: [issued(['w'], { cost_bearer: 'WARRANTY' })],
      split: true,
      blocked: true,
    },
    {
      name: 'split: every bearer is invoiced',
      lines: [line('w', 'WARRANTY'), line('a')],
      invoices: [issued(['w'], { cost_bearer: 'WARRANTY' }), issued(['a'])],
      split: true,
      blocked: false,
    },
    {
      name: 'split: the goodwill part of a shared line is missing',
      lines: [line('g', 'GOODWILL', goodwill)],
      invoices: [issued(['g'])],
      split: true,
      blocked: true,
    },
  ];

  it.each(cases)(
    'judges completed work by the billing rounds: $name',
    async ({ lines, invoices = [], round = 0, task, split, blocked }) => {
      const client = createMockClient({
        splitInvoicing: split,
        workshopOrders: [
          {
            id: 'wo-done',
            order_number: 'WO-2026-0100',
            status: 'COMPLETED',
            billing_round: round,
            invoices,
            tasks: [{ cost_bearer: task ?? 'CUSTOMER', line_items: lines }],
          },
        ],
      });

      const summary = await collectCustomerErasureBlockers(
        client,
        tenantId,
        customerId,
      );

      expect(summary.countsByCategory).toEqual(
        blocked ? { OPEN_WORKSHOP_ORDER: 1 } : {},
      );
    },
  );

  it.each([
    ['only credited invoices', [issued(['a'], credited)], true],
    [
      'a credited and a counting invoice',
      [issued(['a'], credited), issued(['b'], { billing_round: 1 })],
      undefined,
    ],
    ['no issued invoice', [issued(['a'], { status: 'DRAFT' })], undefined],
  ])('marks completed work as credited: %s', async (_name, invoices, flag) => {
    const summary = await collectCustomerErasureBlockers(
      createMockClient({
        workshopOrders: [
          {
            id: 'wo-done',
            order_number: 'WO-2026-0100',
            status: 'COMPLETED',
            billing_round: 1,
            invoices,
            tasks: [
              { cost_bearer: 'CUSTOMER', line_items: [line('a'), line('c')] },
            ],
          },
        ],
      }),
      tenantId,
      customerId,
    );

    expect(summary.items).toHaveLength(1);
    expect(summary.items[0].credited).toBe(flag);
  });

  it('blocks on completed work that no invoice covers yet', async () => {
    const client = createMockClient();

    await collectCustomerErasureBlockers(client, tenantId, customerId);

    const workshopCalls = vi.mocked(client.workshopOrder.findMany).mock.calls;
    expect(JSON.stringify(workshopCalls)).toContain(
      '"status":"COMPLETED","purpose":"CUSTOMER_REPAIR"}',
    );
    const salesCalls = vi.mocked(client.salesOrder.findMany).mock.calls;
    expect(JSON.stringify(salesCalls)).toContain(
      '"status":"COMPLETED","invoice":null',
    );
    // AUT-4530: handed over, still to be invoiced.
    expect(JSON.stringify(salesCalls)).toContain('"DELIVERED"');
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

  it('lists the open cost of a returned loaner with its page, without an amount (AUT-3985)', async () => {
    const client = createMockClient({
      openLoanerFees: [
        {
          id: 'loan-fee',
          loaner_vehicle: {
            display_name: 'Pool Octavia',
            site_id: 'site-2',
            site: { name: 'Filiale' },
            vehicle: { plate: null },
          },
        },
      ],
    });

    const summary = await collectCustomerErasureBlockers(
      client,
      'tenant-1',
      'cust-1',
    );

    expect(summary.totalAmount).toBe('0.00');
    expect(summary.items).toEqual([
      {
        category: 'OPEN_LOANER_FEE',
        id: 'loan-fee',
        reference: 'Pool Octavia',
        amount: null,
        currency: null,
        loanerFee: {
          id: 'loan-fee',
          number: 'Pool Octavia',
          href: '/workshop/loaner-vehicles',
          siteId: 'site-2',
          siteName: 'Filiale',
        },
      },
    ]);
    await expect(refusal(client)).rejects.toMatchObject({
      response: { code: 'CUSTOMER_ERASURE_BLOCKED', count: 1 },
    });
  });

  it("asks main's rule for every site and leaves out a cost whose sales order already blocks", async () => {
    const client = createMockClient();

    await refusal(client);

    const where = vi
      .mocked(client.loanerBooking.findMany)
      .mock.calls.map(([args]) => args?.where)
      .find((candidate) => candidate?.AND);
    const salesWhere = vi.mocked(client.salesOrder.findMany).mock.calls[0][0]
      ?.where;
    expect(where).toEqual({
      tenant_id: 'tenant-1',
      customer_id: 'cust-1',
      AND: [
        buildOpenLoanerFeeWhere('tenant-1', null),
        {
          OR: [
            { fee_sales_order_id: null },
            { fee_sales_order: { isNot: salesWhere } },
          ],
        },
      ],
    });
    // Billed and waived costs are no blocker; no site narrows the rule.
    expect(buildOpenLoanerFeeWhere('tenant-1', null)).toMatchObject({
      status: 'RETURNED',
      OR: [
        { fee_waived_at: null },
        { charges: { some: { tenant_id: 'tenant-1', waived_at: null } } },
      ],
    });
    expect(buildOpenLoanerFeeWhere('tenant-1', null)).not.toHaveProperty(
      'loaner_vehicle',
    );
    expect(buildOpenLoanerFeeWhere('tenant-1', 'site-1')).toHaveProperty(
      'loaner_vehicle',
      { site_id: 'site-1' },
    );
  });

  it('does not refuse for a mere reservation, which only needs a confirmation', async () => {
    await expect(
      refusal(createMockClient({ loanerBookings: [loaner('RESERVED')] })),
    ).resolves.toBeUndefined();
  });
});
