import { describe, expect, it, jest } from '@jest/globals';
import { Prisma, SalesOrderStatus } from '@prisma/client';
import {
  assertNotInvoicedMeanwhile,
  createDraftInvoiceFromOrder,
  lockSalesOrderRow,
} from './sales-order-invoice.helpers.js';

const params = { tenantId: 'tenant-1', siteId: 'site-1', orderId: 'so-1' };

const storedLine = (unitPrice: number) => ({
  id: 'item-1',
  catalog_item_id: null,
  description: 'Teil',
  quantity: new Prisma.Decimal(1),
  unit_price: new Prisma.Decimal(unitPrice),
  tax_rate: new Prisma.Decimal(20),
  line_discount_type: null,
  line_discount_value: null,
});

function fakeTx(order: Record<string, unknown> | null) {
  const calls: string[] = [];
  const tx = {
    // The site lock and the order row lock are the two raw statements.
    $queryRaw: jest.fn(async (sql: TemplateStringsArray) => {
      const site = sql.join('').includes('FROM sites');
      calls.push(site ? 'lock site' : 'lock order');
      return [{ id: site ? 'site-1' : 'so-1', is_active: true }];
    }),
    salesOrder: {
      findFirst: jest.fn(async (_args: unknown) => {
        calls.push('read');
        return order && { status: SalesOrderStatus.CONFIRMED, ...order };
      }),
    },
    site: {
      findFirst: jest.fn(async () => ({
        id: 'site-1',
        legal_entity_id: 'le-1',
      })),
    },
    financeSettings: { findFirst: jest.fn(async () => null) },
    revenueGroup: { findMany: jest.fn(async () => []) },
    catalogItem: { findMany: jest.fn(async () => []) },
    invoice: {
      findFirst: jest.fn(
        async (_args: unknown): Promise<{ id: string } | null> => null,
      ),
      create: jest.fn(async (args: { data: Record<string, unknown> }) => ({
        id: 'inv-1',
        ...args.data,
      })),
    },
  };
  return { tx, calls, client: tx as unknown as Prisma.TransactionClient };
}

/** The call parameters with a credit limit check that lets everything through. */
function withCreditCheck(assertCreditLimit = jest.fn(async () => {})) {
  return { ...params, assertCreditLimit };
}

describe('sales order invoice helpers (AUT-3357)', () => {
  it('AUT-4369: books a labor line to the labor revenue group and a free line to the manual one', async () => {
    const { tx, client } = fakeTx({
      id: 'so-1',
      customer_id: 'c-1',
      vehicle_id: null,
      invoice: null,
      items: [
        { ...storedLine(90), is_labor: true },
        { ...storedLine(5), id: 'item-2', is_labor: false },
      ],
    });
    tx.financeSettings.findFirst.mockResolvedValue({
      default_revenue_group_labor_id: 4,
      default_revenue_group_manual_id: 9,
    } as never);
    tx.revenueGroup.findMany.mockResolvedValue([
      { id: 4, name: 'Arbeit', is_active: true },
      { id: 9, name: 'Sonstiges', is_active: true },
    ] as never);

    await createDraftInvoiceFromOrder(client, withCreditCheck());

    expect(tx.invoice.create.mock.calls[0][0].data.items).toMatchObject({
      create: [
        { revenue_group_id: 4, revenue_group_name: 'Arbeit' },
        { revenue_group_id: 9, revenue_group_name: 'Sonstiges' },
      ],
    });
  });

  it('locks the site, then the order row within the tenant, before it reads the lines', async () => {
    const { tx, calls, client } = fakeTx({
      id: 'so-1',
      customer_id: 'c-1',
      vehicle_id: null,
      invoice: null,
      items: [storedLine(500)],
    });

    await createDraftInvoiceFromOrder(client, withCreditCheck());

    expect(calls.slice(0, 3)).toEqual(['lock site', 'lock order', 'read']);
    expect(tx.$queryRaw.mock.calls[1]).toEqual(
      expect.arrayContaining(['so-1', 'tenant-1']),
    );
    expect(tx.invoice.create.mock.calls[0][0].data).toMatchObject({
      total_net: new Prisma.Decimal(500),
      total_gross: new Prisma.Decimal(600),
    });
  });

  // The rate includes VAT: 7 x 35.00 must stay 245.00, although 7 x 29.17 net + 20 % is 245.03.
  it.each([
    ['one day', 3900, 1, 32.5, 39],
    ['seven days with rounding', 3500, 7, 29.17, 245],
  ])(
    'invoices a loaner cost of %s at the agreed amount (AUT-3985)',
    async (_case, feeCents, days, net, gross) => {
      const { tx, client } = fakeTx({
        id: 'so-1',
        customer_id: 'c-1',
        vehicle_id: null,
        invoice: null,
        loaner_fee_booking: { fee_unit_price_cents: feeCents },
        items: [{ ...storedLine(net), quantity: new Prisma.Decimal(days) }],
      });

      await createDraftInvoiceFromOrder(client, withCreditCheck());

      const { data } = tx.invoice.create.mock.calls[0][0];
      expect(Number(data.total_gross)).toBe(gross);
      expect(data.items).toMatchObject({
        create: [{ gross_unit_price: new Prisma.Decimal(feeCents).div(100) }],
      });
    },
  );

  it('leaves a loaner line with a changed net price net-priced (AUT-3985)', async () => {
    const { tx, client } = fakeTx({
      id: 'so-1',
      customer_id: 'c-1',
      vehicle_id: null,
      invoice: null,
      loaner_fee_booking: { fee_unit_price_cents: 3500 },
      items: [storedLine(50)],
    });

    await createDraftInvoiceFromOrder(client, withCreditCheck());

    expect(Number(tx.invoice.create.mock.calls[0][0].data.total_gross)).toBe(
      60,
    );
  });

  it.each([
    [
      'an invoice exists by now',
      { invoice: { id: 'inv-first' }, items: [storedLine(1)] },
      { code: 'SALES_ORDER_HAS_INVOICE', invoiceId: 'inv-first' },
    ],
    [
      'the order was handed over with a delivery note (AUT-4530)',
      {
        status: SalesOrderStatus.DELIVERED,
        invoice: null,
        items: [storedLine(1)],
      },
      { code: 'SALES_ORDER_ALREADY_DELIVERED' },
    ],
    [
      'the lines were removed meanwhile',
      { invoice: null, items: [] },
      { code: 'SALES_ORDER_NO_ITEMS' },
    ],
  ])('writes no draft when %s', async (_name, order, response) => {
    const { tx, client } = fakeTx(order);

    await expect(
      createDraftInvoiceFromOrder(client, withCreditCheck()),
    ).rejects.toMatchObject({ response });
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });

  it.each([
    [333.33, true],
    [333.34, false],
  ])(
    'creates a walk-in draft of %s net only up to the AT limit (AUT-3368)',
    async (net, allowed) => {
      const { tx, client } = fakeTx({
        id: 'so-1',
        customer_id: 'walk-in',
        customer: { is_walk_in: true },
        vehicle_id: null,
        invoice: null,
        items: [storedLine(net)],
      });
      Object.assign(tx, {
        legalEntity: {
          findFirstOrThrow: jest.fn(async () => ({
            country_iso: 'AT',
            small_amount_invoice_limit: null,
          })),
        },
      });

      const draft = createDraftInvoiceFromOrder(client, withCreditCheck());

      if (allowed) await draft;
      else
        await expect(draft).rejects.toMatchObject({
          response: { code: 'WALK_IN_LIMIT_EXCEEDED' },
        });
      expect(tx.invoice.create).toHaveBeenCalledTimes(allowed ? 1 : 0);
    },
  );

  it('limits a walk-in order by its payer: a stored recipient takes any total (AUT-3368)', async () => {
    const { tx, client } = fakeTx({
      id: 'so-1',
      customer_id: 'walk-in',
      customer: { is_walk_in: true },
      bill_to_customer_id: 'firm',
      bill_to_customer: { is_walk_in: false },
      vehicle_id: null,
      invoice: null,
      items: [storedLine(1000)],
    });

    await createDraftInvoiceFromOrder(client, withCreditCheck());

    expect(tx.invoice.create).toHaveBeenCalledTimes(1);
  });

  it.each([
    [SalesOrderStatus.CONFIRMED, 1],
    [SalesOrderStatus.IN_PROGRESS, 1],
    [SalesOrderStatus.COMPLETED, 0],
  ])(
    'checks the credit limit of a %s order %i time(s) (AUT-4520)',
    async (status, times) => {
      const { client } = fakeTx({
        id: 'so-1',
        customer_id: 'c-1',
        vehicle_id: null,
        invoice: null,
        status,
        items: [storedLine(1)],
      });
      const assertCreditLimit = jest.fn(async () => {});

      await createDraftInvoiceFromOrder(
        client,
        withCreditCheck(assertCreditLimit),
      );

      expect(assertCreditLimit).toHaveBeenCalledTimes(times);
    },
  );

  it('reports a missing order when the row cannot be locked', async () => {
    const { tx, client } = fakeTx(null);
    tx.$queryRaw.mockResolvedValueOnce([]);

    await expect(
      lockSalesOrderRow(client, 'tenant-2', ['site-1'], 'so-1'),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('rejects a change with its own code once an invoice exists', async () => {
    const { tx, client } = fakeTx(null);
    await expect(
      assertNotInvoicedMeanwhile(client, 'tenant-1', 'so-1'),
    ).resolves.toBeUndefined();

    tx.invoice.findFirst.mockResolvedValueOnce({ id: 'inv-1' });
    await expect(
      assertNotInvoicedMeanwhile(client, 'tenant-1', 'so-1'),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'SALES_ORDER_INVOICED_MEANWHILE' },
    });
    expect(tx.invoice.findFirst).toHaveBeenLastCalledWith({
      where: { tenant_id: 'tenant-1', sales_order_id: 'so-1' },
      select: { id: true },
    });
  });
});
