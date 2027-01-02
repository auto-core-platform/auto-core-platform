import { describe, expect, it } from 'vitest';
import { CostBearer, PriceSource, Prisma } from '@prisma/client';
import { repriceOrderLines } from '../sales/helpers/sales-order-reprice.helpers.js';
import { priceNewTaskLines } from '../workshop/workshop-line-pricing.js';
import type { SubmittedLineItem } from '../workshop/workshop-task-line-items.helpers.js';
import { groupPricingDb } from './group-db.spec.support.js';
import { repriceLines } from './reprice-lines.js';

const db = () => groupPricingDb({ customers: { c1: 'WERK' } });
const context = { customerId: 'c1' };
const line = {
  catalog_item_id: 'part-1',
  price_source: PriceSource.GROUP_RULE,
  unit_price: 50,
};
const reason = {
  price_source: PriceSource.GROUP_RULE,
  price_group_code: 'WERK',
  price_rule_name: 'Rule WERK',
};

describe('one price for a group customer on every document (AUT-4354)', () => {
  it('prices a new line with price, discount and reason', async () => {
    const [priced] = await repriceLines(db(), 'tenant-1', context, [line]);

    expect(priced).toMatchObject({
      unit_price: 50,
      line_discount_value: 10,
      reason,
    });
  });

  it('prices new sales order lines and leaves unchanged stored ones', async () => {
    const before = {
      id: 'l1',
      unit_price: new Prisma.Decimal(48),
      line_discount_value: null,
    };

    const { lines } = await repriceOrderLines(
      db(),
      'tenant-1',
      context,
      [{ ...line, id: 'l1', unit_price: 48 }, line],
      [before],
    );

    expect(lines[0]).not.toHaveProperty('reason');
    expect(lines[0]).toMatchObject({ unit_price: 48 });
    expect(lines[1]).toMatchObject({ line_discount_value: 10, reason });
  });

  it('prices a new workshop part line like the other documents', async () => {
    const tx = {
      ...db(),
      workshopTask: {
        findFirstOrThrow: () =>
          Promise.resolve({
            cost_bearer: CostBearer.CUSTOMER,
            workshop_order: {
              customer_id: 'c1',
              bill_to_customer_id: null,
              vehicle_id: null,
            },
          }),
      },
    } as unknown as Prisma.TransactionClient;

    const [priced] = await priceNewTaskLines(
      tx,
      { tenantId: 'tenant-1', siteId: 'site-1', taskId: 'task-1' },
      [
        {
          type: 'PART',
          catalogItemId: 'part-1',
          priceSource: PriceSource.GROUP_RULE,
          unitPrice: 50,
        } as SubmittedLineItem,
      ],
    );

    expect(priced).toMatchObject({
      unitPrice: 50,
      lineDiscountPercent: 10,
      reason,
    });
  });
});
