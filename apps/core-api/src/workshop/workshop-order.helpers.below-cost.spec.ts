import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

function lineOf(line: Record<string, unknown>) {
  const order = {
    invoices: [],
    loaner_bookings: [],
    online_booking_request: null,
    tasks: [
      {
        id: 't1',
        status: 'DONE',
        line_items: [
          {
            id: 'li-1',
            type: WorkshopLineItemType.PART,
            quantity: new Prisma.Decimal(1),
            ...line,
          },
        ],
      },
    ],
  } as never;
  return normalizeWorkshopOrder(order).tasks[0]?.lineItems[0];
}

const stock = (cost: number | null) => ({
  catalog_item: {
    ean: null,
    unit: 'PCS',
    cost_price: cost === null ? null : new Prisma.Decimal(cost),
  },
});

describe('normalizeWorkshopOrder belowCost (AUT-4066)', () => {
  it.each([
    ['under the stock cost', 1, stock(35), true],
    ['under the catalogue estimate', 1, { cost_price_est: 35 }, true],
    ['at cost', 35, stock(35), undefined],
    ['at 0 (the "no price" hint covers it)', 0, stock(35), undefined],
    ['without any cost', 1, stock(null), undefined],
  ])('a price %s', (_name, price, extra, expected) => {
    const line = lineOf({ unit_price: new Prisma.Decimal(price), ...extra });

    expect(line).toMatchObject({ unitPrice: price });
    expect((line as { belowCost?: boolean }).belowCost).toBe(expected);
    expect(JSON.stringify(line)).not.toContain('cost_price');
  });
});
