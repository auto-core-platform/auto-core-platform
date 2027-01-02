import { describe, expect, it } from 'vitest';
import { PriceSource, Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  columnsForChoice,
  followsPayer,
  planLines,
  planStateHash,
  taskTotals,
  type NewLinePrice,
  type PayerPriceLine,
} from './workshop-payer-prices.plan.js';

const money = (value: number) => new Prisma.Decimal(value);

function line(extra: Partial<PayerPriceLine> = {}): PayerPriceLine {
  return {
    id: 'l1',
    type: WorkshopLineItemType.LABOR,
    item_no: 'A',
    description: 'Work',
    quantity: money(2),
    unit_price: money(100),
    gross_unit_price: null,
    line_discount_type: null,
    line_discount_value: null,
    price_source: null,
    price_group_code: null,
    price_rule_id: null,
    price_rule_name: null,
    priced_at: null,
    catalog_item_id: null,
    labor_operation_id: null,
    labor_category_id: null,
    package_group_id: null,
    package_version_id: null,
    standard_fee_id: null,
    deduction_reason: null,
    linked_line_id: null,
    line_kind: null,
    is_fixed_price: false,
    free_of_charge: null,
    cost_bearer: null,
    part_execution_status: null,
    ...extra,
  };
}

const price = (unitPrice: number): NewLinePrice => ({
  unit_price: money(unitPrice),
  gross_unit_price: null,
  line_discount_type: null,
  line_discount_value: null,
  reason: {
    price_source: PriceSource.GROUP_RULE,
    price_group_code: null,
    price_rule_id: null,
    price_rule_name: null,
    priced_at: new Date(),
  },
});

const planned = (lines: PayerPriceLine[], unitPrice = 70) =>
  planLines(lines, new Map(lines.map((l) => [l.id, price(unitPrice)])));

describe('payer price plan (AUT-4749)', () => {
  it.each([
    ['a fixed price', { is_fixed_price: true }],
    ['a free line (AUT-4775)', { free_of_charge: true }],
    ['a package line', { package_group_id: 'p' }],
    ['a package price', { price_source: PriceSource.PACKAGE }],
    ['a deduction', { deduction_reason: 'goodwill' }],
    ['a deposit line', { linked_line_id: 'other' }],
    ['a standard fee', { standard_fee_id: 'fee' }],
    ['a line with its own payer', { cost_bearer: 'WARRANTY' as const }],
    ['a free-text part', { type: WorkshopLineItemType.PART }],
  ])('leaves %s alone', (_name, extra) => {
    expect(followsPayer(line(extra))).toBe(false);
  });

  it('lists only lines whose price or discount changes', () => {
    expect(planned([line()], 100)).toEqual([]);
    expect(planned([line()])).toHaveLength(1);
  });

  it('counts a hand-entered price in the new total only when asked', () => {
    const lines = [line({ price_source: PriceSource.MANUAL })];

    expect(taskTotals(lines, planned(lines))).toEqual({
      oldTotal: '200.00',
      newTotal: '200.00',
    });
    expect(taskTotals(lines, planned(lines), true).newTotal).toBe('140.00');
  });

  it('marks a kept labor price as decided, so invoicing keeps it', () => {
    const columns = columnsForChoice(planned([line()]), {
      choice: 'KEEP',
      paidByThirdParty: true,
    }).get('l1');

    expect(columns).toEqual({
      price_source: PriceSource.COMMON_PRICE,
      priced_at: expect.any(Date),
    });
  });

  it('without an answer prices labor for a third party but not a part', () => {
    const part = line({
      id: 'p1',
      type: WorkshopLineItemType.PART,
      catalog_item_id: 'c',
    });

    const writes = columnsForChoice(planned([line(), part]), {
      paidByThirdParty: true,
    });

    expect([...writes.keys()]).toEqual(['l1']);
  });

  it('becomes stale when the lines were changed', () => {
    const input = {
      costBearer: 'CUSTOMER' as const,
      payerCustomerId: null,
      planned: planned([line()]),
    };

    expect(planStateHash({ ...input, lineItemsVersion: 1 })).not.toBe(
      planStateHash({ ...input, lineItemsVersion: 2 }),
    );
  });
});
