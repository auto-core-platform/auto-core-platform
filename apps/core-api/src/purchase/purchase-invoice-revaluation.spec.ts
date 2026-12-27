import { Prisma, PurchaseCostType, PurchasePriceChoice } from '@prisma/client';
import {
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

  it('counts only delivered pieces and leaves a complained price out', () => {
    expect(
      run([line({ shortage_quantity: d(2) })], { 'poi-1': goods() }),
    ).toEqual([
      { item: 'item-1', units: 10, stockable: '40.00', total: '40.00' },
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
