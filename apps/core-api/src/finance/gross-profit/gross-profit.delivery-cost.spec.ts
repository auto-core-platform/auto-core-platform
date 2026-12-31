import { Prisma } from '@prisma/client';
import { describe, expect, it, jest } from '@jest/globals';
import { loadDeliveryCosts } from './gross-profit.delivery-cost.js';
import { buildEntries } from './gross-profit.entries.js';
import { sumRows, toFigures } from './gross-profit.figures.js';

const d = (value: number | string) => new Prisma.Decimal(value);

const booked = (quantity: number, cost: string | null) => ({
  inventory_transaction: {
    quantity: d(quantity),
    cost_basis: cost === null ? null : d(cost),
  },
});

const prismaWith = (bookings: object[], delivered = 4) => ({
  invoiceDeliveryLine: {
    findMany: jest.fn(async (_args: unknown) => [
      {
        invoice_item_id: 'item-1',
        quantity: d(3),
        delivery_line: { quantity: d(delivered), stock_bookings: bookings },
      },
    ]),
  },
});

const costsOf = (prisma: object, ids = ['item-1']) =>
  loadDeliveryCosts(prisma as never, 'tenant-1', ids);

describe('cost of a collective invoice (AUT-4537)', () => {
  it('puts the cost of 3 billed out of 4 delivered filters into the counter row', async () => {
    const costs = await costsOf(prismaWith([booked(-4, '5.00')]));
    const [entry] = buildEntries(
      [
        {
          id: 'inv',
          kind: 'invoice',
          source: 'other',
          net: d('37.50'),
          vat: d('7.50'),
          gross: d('45.00'),
          lines: [{ invoice_item_id: 'item-1', net: d('37.50') }],
        } as Parameters<typeof buildEntries>[0][number],
      ],
      {
        items: new Map([
          [
            'item-1',
            {
              quantity: d(3),
              catalogItemId: 'part-1',
              lineType: null,
              workshop: false,
            },
          ],
        ]),
        credits: new Map(),
        costs,
        hours: { sold: new Map(), credited: new Map() },
        carCosts: new Map(),
      },
    );
    const rows = sumRows([entry], { cost: d(0), grossMargin: d(0) });

    expect(costs.get('item-1')?.cost.toFixed(2)).toBe('15.00');
    expect(costs.get('item-1')?.coverage.toNumber()).toBe(1);
    expect(
      toFigures(rows.get('parts_counter')!, 'parts_counter'),
    ).toMatchObject({ revenue: '37.50', gross_profit: '22.50' });
  });

  it('reads the handover bookings only, also over released links', async () => {
    const prisma = prismaWith([booked(-4, '5.00')]);
    await costsOf(prisma);

    const query = prisma.invoiceDeliveryLine.findMany.mock.calls[0][0];
    expect(query).toMatchObject({
      where: { tenant_id: 'tenant-1', invoice_item_id: { in: ['item-1'] } },
      select: {
        delivery_line: {
          select: { stock_bookings: { where: { return_id: null } } },
        },
      },
    });
    expect(JSON.stringify(query)).not.toContain('released_by_credit_note_id');
  });

  it('covers only the pieces with a known cost', async () => {
    const costs = await costsOf(
      prismaWith([booked(-2, '5.00'), booked(-2, null)]),
    );
    expect(costs.get('item-1')?.coverage.toNumber()).toBe(0.5);
  });

  it('asks nothing without such invoices', async () => {
    const prisma = prismaWith([]);
    expect((await costsOf(prisma, [])).size).toBe(0);
    expect(prisma.invoiceDeliveryLine.findMany).not.toHaveBeenCalled();
  });
});
