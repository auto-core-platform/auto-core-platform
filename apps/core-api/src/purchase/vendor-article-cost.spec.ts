import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { rememberVendorCosts } from './vendor-article-cost.js';
import type { ValidatedAggregatedReceiptItem } from './purchase-receipt.helpers.js';

const ORDER = { tenantId: 'tenant-1', vendorId: 'vendor-1' };
// A pure fixture: nothing compares it with today.
const RECEIVED_ON = new Date('2020-03-04T00:00:00.000Z');
const line = (cost: number | null, estimated = false) => ({
  catalog_item_id: 'part-1',
  unit_cost: cost === null ? null : new Prisma.Decimal(cost),
  cost_estimated: estimated,
});
const received = (unitCost?: number) =>
  [
    { poItem: { id: 'line-1' }, received: { itemId: 'line-1', unitCost } },
  ] as unknown as ValidatedAggregatedReceiptItem[];

function transaction(updated: number, existing: { id: string } | null = null) {
  const vendorArticle = {
    updateMany: vi.fn().mockResolvedValue({ count: updated }),
    createMany: vi.fn(),
    findFirst: vi.fn().mockResolvedValue(existing),
  };
  const tx = { vendorArticle } as unknown as Prisma.TransactionClient;
  return { tx, vendorArticle };
}

describe('rememberVendorCosts (AUT-3712)', () => {
  it('puts the order price and the receipt date on the tenant supplier link', async () => {
    const { tx, vendorArticle } = transaction(1);

    await rememberVendorCosts(
      tx,
      ORDER,
      received(),
      new Map([['line-1', line(12.5)]]),
      RECEIVED_ON,
    );

    expect(vendorArticle.updateMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        vendor_id: 'vendor-1',
        catalog_item_id: 'part-1',
        OR: [
          { last_cost_at: null },
          { last_cost_at: { lt: new Date('2020-03-05T00:00:00.000Z') } },
        ],
      },
      data: {
        last_cost: new Prisma.Decimal(12.5),
        last_cost_at: RECEIVED_ON,
      },
    });
    expect(vendorArticle.createMany).not.toHaveBeenCalled();
  });

  it('creates a link without a number, at the price of this delivery', async () => {
    const { tx, vendorArticle } = transaction(0);

    await rememberVendorCosts(
      tx,
      ORDER,
      received(11),
      new Map([['line-1', line(12.5)]]),
      RECEIVED_ON,
    );

    expect(vendorArticle.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          vendor_article_no: '',
          catalog_item_id: 'part-1',
          last_cost: new Prisma.Decimal(11),
          last_cost_at: RECEIVED_ON,
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('leaves a price of a later day and adds no second link', async () => {
    const { tx, vendorArticle } = transaction(0, { id: 'link-1' });

    await rememberVendorCosts(
      tx,
      ORDER,
      received(),
      new Map([['line-1', line(12.5)]]),
      RECEIVED_ON,
    );

    expect(vendorArticle.createMany).not.toHaveBeenCalled();
  });

  it.each([
    ['an unpriced line', line(null)],
    ['a free delivery', line(0)],
    ['an estimated price', line(9, true)],
  ])('writes nothing for %s', async (_label, orderLine) => {
    const { tx, vendorArticle } = transaction(0);

    await rememberVendorCosts(
      tx,
      ORDER,
      received(),
      new Map([['line-1', orderLine]]),
      RECEIVED_ON,
    );

    expect(vendorArticle.updateMany).not.toHaveBeenCalled();
    expect(vendorArticle.createMany).not.toHaveBeenCalled();
  });
});
