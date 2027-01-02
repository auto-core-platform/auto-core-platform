import { describe, expect, it } from 'vitest';
import { Prisma, PurchaseCostType, PurchasePriceChoice } from '@prisma/client';
import {
  allocateReceivedUnits,
  collectReceiptRevaluations,
  collectRevaluations,
  type BilledGoods,
  type BilledLine,
} from './purchase-invoice-revaluation.js';

import Decimal = Prisma.Decimal;

const d = (value: number) => new Decimal(value);
const line = (over: Partial<BilledLine> = {}): BilledLine => ({
  purchase_order_item_id: 'poi-1',
  quantity: d(12),
  shortage_quantity: d(0),
  complaint_quantity: d(0),
  released_quantity: d(0),
  booked_unit_difference: null,
  unit_price: d(9),
  price_choice: null,
  cost_type: null,
  ...over,
});
const freight = (amount: number) =>
  line({
    purchase_order_item_id: null,
    quantity: d(1),
    unit_price: d(amount),
    cost_type: PurchaseCostType.FREIGHT,
  });
const goods = (over: Partial<BilledGoods> = {}): BilledGoods => ({
  legalEntityId: 'le-1',
  catalogItemId: 'item-1',
  receiptCost: d(5),
  freightInCost: true,
  ...over,
});
const run = (lines: BilledLine[], map: Record<string, BilledGoods>) =>
  collectRevaluations(lines, new Map(Object.entries(map))).map((request) => ({
    item: request.catalogItemId,
    units: request.units.toNumber(),
    stockable: request.stockableTotal.toFixed(2),
    total: request.total.toFixed(2),
  }));

describe('collectRevaluations (AUT-3275)', () => {
  it('takes the difference to the price the goods were booked at', () => {
    expect(run([line()], { 'poi-1': goods() })).toEqual([
      { item: 'item-1', units: 12, stockable: '48.00', total: '48.00' },
    ]);
  });

  it('splits freight by goods value', () => {
    const lines = [
      line({ quantity: d(10), unit_price: d(5) }),
      line({
        purchase_order_item_id: 'poi-2',
        quantity: d(10),
        unit_price: d(15),
      }),
      freight(20),
    ];
    expect(
      run(lines, {
        'poi-1': goods(),
        'poi-2': goods({ catalogItemId: 'item-2', receiptCost: d(15) }),
      }),
    ).toEqual([
      { item: 'item-1', units: 10, stockable: '5.00', total: '5.00' },
      { item: 'item-2', units: 10, stockable: '15.00', total: '15.00' },
    ]);
  });

  it('keeps freight as expense when the legal entity switched it off', () => {
    expect(
      run([line({ unit_price: d(5) }), freight(20)], {
        'poi-1': goods({ freightInCost: false }),
      }),
    ).toEqual([]);
  });

  it('keeps freight of a bill without order lines as expense', () => {
    expect(run([freight(20)], {})).toEqual([]);
  });

  it('takes only delivered pieces into stock and leaves a complained price out', () => {
    expect(
      run([line({ shortage_quantity: d(2) })], { 'poi-1': goods() }),
    ).toEqual([
      { item: 'item-1', units: 10, stockable: '40.00', total: '48.00' },
    ]);
    expect(
      run([line({ price_choice: PurchasePriceChoice.COMPLAINT })], {
        'poi-1': goods(),
      }),
    ).toEqual([]);
  });

  it('does not invent a price for goods booked without a value', () => {
    expect(run([line()], { 'poi-1': goods({ receiptCost: null }) })).toEqual(
      [],
    );
  });
});

describe('cost lines and bills before the goods (AUT-3275)', () => {
  const packaging = line({
    purchase_order_item_id: null,
    quantity: d(1),
    unit_price: d(12),
    cost_type: PurchaseCostType.PACKAGING,
  });
  const missing = (id: string, over: Partial<BilledLine> = {}) => ({
    ...line({ shortage_quantity: d(12), ...over }),
    id,
  });
  const taken = (
    lines: Array<BilledLine & { id: string }>,
    quantity: number,
    receivedBefore = 0,
  ) =>
    [
      ...allocateReceivedUnits(lines, {
        quantity: d(quantity),
        receivedBefore: d(receivedBefore),
      }),
    ].map(([id, units]) => [
      id,
      units.quantity.toNumber(),
      units.complained.toNumber(),
    ]);

  it('takes packaging into the cost price like freight', () => {
    expect(
      run([line({ unit_price: d(5) }), packaging], { 'poi-1': goods() }),
    ).toEqual([
      { item: 'item-1', units: 12, stockable: '12.00', total: '12.00' },
    ]);
  });

  it('books the price of goods not delivered yet as price difference', () => {
    expect(run([missing('a')], { 'poi-1': goods() })).toEqual([
      { item: 'item-1', units: 0, stockable: '0.00', total: '48.00' },
    ]);
  });

  it('gives a later receipt the missing units of the oldest bill first', () => {
    const half = { quantity: d(6), shortage_quantity: d(6) };
    const lines = [missing('a', half), missing('b', half)];
    expect(taken(lines, 8)).toEqual([
      ['a', 6, 0],
      ['b', 2, 0],
    ]);
    expect(taken(lines, 4, 8)).toEqual([['b', 4, 0]]);
    expect(taken(lines, 3, 12)).toEqual([]);
  });

  it('counts complained units as the last ones of a line', () => {
    const lines = [missing('a', { complaint_quantity: d(2) })];
    expect(taken(lines, 10)).toEqual([['a', 10, 0]]);
    expect(taken(lines, 2, 10)).toEqual([['a', 2, 2]]);
  });

  it('moves price and packaging of the received units into stock', () => {
    const lines = [
      missing('a', { booked_unit_difference: d(4) }),
      { ...packaging, id: 'p' },
    ];
    const [request] = collectReceiptRevaluations(
      lines,
      new Map([['poi-1', goods()]]),
      new Map([['a', { quantity: d(6), complained: d(0) }]]),
    );
    expect(request.stockableTotal.toFixed(2)).toBe('30.00');
    expect(request.total.toFixed(2)).toBe('0.00');
  });

  const received = (
    over: Partial<BilledLine>,
    cost: number | null,
    complained = 0,
  ) =>
    collectReceiptRevaluations(
      [missing('a', over)],
      new Map([
        ['poi-1', goods({ receiptCost: cost === null ? null : d(cost) })],
      ]),
      new Map([['a', { quantity: d(12), complained: d(complained) }]]),
    ).map((request) => [
      request.stockableTotal.toFixed(2),
      request.total.toFixed(2),
    ]);

  it('clears the booked difference when the delivery costs the billed price', () => {
    // Stock takes nothing: the receipt already booked 9.00.
    expect(received({ booked_unit_difference: d(4) }, 9)).toEqual([
      ['0.00', '-48.00'],
    ]);
  });

  it('keeps only what the delivery price leaves open', () => {
    expect(received({ booked_unit_difference: d(4) }, 7)).toEqual([
      ['24.00', '-24.00'],
    ]);
  });

  it('leaves a bill posted without revaluation and goods without a value alone', () => {
    expect(received({ booked_unit_difference: null }, 5)).toEqual([]);
    expect(received({ booked_unit_difference: d(4) }, null)).toEqual([]);
  });

  it('counts a released complaint only once', () => {
    // 12 billed, 2 complained and released: all 10 that still arrive were accepted.
    const lines = [
      missing('a', { complaint_quantity: d(2), released_quantity: d(2) }),
    ];
    expect(taken(lines, 10)).toEqual([['a', 10, 0]]);
  });
});
