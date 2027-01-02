import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  planSalesPickConsumption,
  type OpenSalesPick,
} from './invoice-sales-picks.helpers.js';

import Decimal = Prisma.Decimal;

const pick = (id: string, item: string, open: number): OpenSalesPick => ({
  id,
  site_id: 'site-1',
  catalog_item_id: item,
  source_location_id: 'bin-1',
  pick_location_id: 'kom',
  open: new Decimal(open),
});

describe('planSalesPickConsumption', () => {
  it('consumes the picks fully when the invoice matches the picks', () => {
    const plan = planSalesPickConsumption(
      [pick('p1', 'a', 3)],
      [{ id: 'i1', catalog_item_id: 'a', quantity: new Decimal(3) }],
    );
    expect(plan.consumptions.map((c) => c.quantity.toNumber())).toEqual([3]);
    expect(plan.remainingByItemId.get('i1')?.toNumber()).toBe(0);
    expect(plan.picks[0].open.toNumber()).toBe(0);
  });

  it('leaves the lowered quantity open for release', () => {
    const plan = planSalesPickConsumption(
      [pick('p1', 'a', 3)],
      [{ id: 'i1', catalog_item_id: 'a', quantity: new Decimal(2) }],
    );
    expect(plan.consumptions[0].quantity.toNumber()).toBe(2);
    expect(plan.picks[0].open.toNumber()).toBe(1);
  });

  it('leaves quantity beyond the picks to the allocation', () => {
    const plan = planSalesPickConsumption(
      [pick('p1', 'a', 3)],
      [{ id: 'i1', catalog_item_id: 'a', quantity: new Decimal(5) }],
    );
    expect(plan.consumptions[0].quantity.toNumber()).toBe(3);
    expect(plan.remainingByItemId.get('i1')?.toNumber()).toBe(2);
  });

  it('spans several picks per catalog item and ignores other items', () => {
    const plan = planSalesPickConsumption(
      [pick('p1', 'a', 1), pick('p2', 'b', 4), pick('p3', 'a', 2)],
      [
        { id: 'i1', catalog_item_id: 'a', quantity: new Decimal(2) },
        { id: 'i2', catalog_item_id: 'a', quantity: new Decimal(1) },
        { id: 'i3', catalog_item_id: null, quantity: new Decimal(1) },
      ],
    );
    expect(
      plan.consumptions.map((c) => [
        c.itemId,
        c.pick.id,
        c.quantity.toNumber(),
      ]),
    ).toEqual([
      ['i1', 'p1', 1],
      ['i1', 'p3', 1],
      ['i2', 'p3', 1],
    ]);
    expect(plan.remainingByItemId.get('i3')?.toNumber()).toBe(1);
    expect(plan.picks.find((p) => p.id === 'p2')?.open.toNumber()).toBe(4);
  });

  it('plans nothing without picks', () => {
    const plan = planSalesPickConsumption(
      [],
      [{ id: 'i1', catalog_item_id: 'a', quantity: new Decimal(2) }],
    );
    expect(plan.consumptions).toHaveLength(0);
    expect(plan.remainingByItemId.get('i1')?.toNumber()).toBe(2);
  });
});
