import { describe, expect, it } from 'vitest';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { normalizeWorkshopOrder } from './workshop-order.helpers.js';

function normalize(line: Record<string, unknown>) {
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
  return normalizeWorkshopOrder(order);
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
    [
      'under cost only after its discount',
      40,
      { ...stock(35), line_discount_value: new Prisma.Decimal(20) },
      true,
    ],
    ['at 0 (the "no price" hint covers it)', 0, stock(35), undefined],
    ['without any cost', 1, stock(null), undefined],
  ])('a price %s', (_name, price, extra, expected) => {
    const answer = normalize({
      unit_price: new Prisma.Decimal(price),
      ...extra,
    });
    const line = answer.tasks[0]?.lineItems[0];

    expect(line).toMatchObject({ unitPrice: price });
    expect((line as { belowCost?: boolean }).belowCost).toBe(expected);
    // The whole answer, raw line relation included, carries no purchase price.
    expect(JSON.stringify(answer)).not.toContain('cost_price');
  });

  it('keeps the other fields of the raw line relation', () => {
    const answer = normalize({
      unit_price: new Prisma.Decimal(1),
      cost_price_est: new Prisma.Decimal(35),
      ...stock(35),
    });

    expect(answer.tasks[0]?.line_items?.[0]).toMatchObject({
      id: 'li-1',
      catalog_item: { ean: null, unit: 'PCS' },
    });
    expect(JSON.stringify(answer)).not.toContain('cost_price');
  });
});
