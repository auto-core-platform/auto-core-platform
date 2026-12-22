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
    salesOrder: {
      updateMany: jest.fn(async (_args: unknown) => {
        calls.push('lock');
        return { count: 1 };
      }),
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

describe('sales order invoice helpers (AUT-3357)', () => {
  it('locks the order row within the tenant before it reads the lines', async () => {
    const { tx, calls, client } = fakeTx({
      id: 'so-1',
      customer_id: 'c-1',
      vehicle_id: null,
      invoice: null,
      items: [storedLine(500)],
    });

    await createDraftInvoiceFromOrder(client, params);

    expect(calls.slice(0, 2)).toEqual(['lock', 'read']);
    expect(tx.salesOrder.updateMany).toHaveBeenNthCalledWith(1, {
      where: { id: 'so-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      data: { updatedAt: expect.any(Date) },
    });
    expect(tx.invoice.create.mock.calls[0][0].data).toMatchObject({
      total_net: new Prisma.Decimal(500),
      total_gross: new Prisma.Decimal(600),
    });
  });

  it.each([
    [
      'an invoice exists by now',
      { invoice: { id: 'inv-first' }, items: [storedLine(1)] },
      { code: 'SALES_ORDER_HAS_INVOICE', invoiceId: 'inv-first' },
    ],
    [
      'the lines were removed meanwhile',
      { invoice: null, items: [] },
      { code: 'SALES_ORDER_NO_ITEMS' },
    ],
  ])('writes no draft when %s', async (_name, order, response) => {
    const { tx, client } = fakeTx(order);

    await expect(
      createDraftInvoiceFromOrder(client, params),
    ).rejects.toMatchObject({ response });
    expect(tx.invoice.create).not.toHaveBeenCalled();
  });

  it('reports a missing order when the row cannot be locked', async () => {
    const { tx, client } = fakeTx(null);
    tx.salesOrder.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      lockSalesOrderRow(client, { id: 'so-1', tenant_id: 'tenant-2' }),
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
