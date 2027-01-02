import { describe, expect, it } from 'vitest';
import { PriceSource, Prisma, WorkshopLineItemType } from '@prisma/client';
import {
  buildCopyTasks,
  currentPriceOf,
  toItem,
  type CopySourceLine,
  type CopySourceTask,
  type CurrentPrices,
} from './workshop-estimate-copy.lines.js';

const dec = (value: number) => new Prisma.Decimal(value);

function line(overrides: Partial<CopySourceLine> = {}): CopySourceLine {
  return {
    id: 'line-1',
    type: WorkshopLineItemType.LABOR,
    item_no: 'LAB',
    description: 'Service',
    quantity: dec(2),
    unit_price: dec(80),
    gross_unit_price: null,
    line_discount_type: null,
    line_discount_value: null,
    tax_rate: null,
    part_execution_status: null,
    package_version_id: null,
    cost_bearer: null,
    customer_share_pct: null,
    price_source: null,
    catalog_item_id: null,
    labor_operation_id: null,
    labor_category_id: null,
    standard_aw: null,
    is_fixed_price: false,
    free_of_charge: null,
    standard_fee_id: null,
    deduction_reason: null,
    linked_line_id: null,
    standard_fee_auto: false,
    ...overrides,
  };
}

const prices: CurrentPrices = {
  operations: new Map([
    [
      'op-fixed',
      {
        standard_aw: dec(1),
        hourly_rate: dec(90),
        fixed_price_net: dec(150),
        fixed_price_follows_price_group: false,
      },
    ],
  ]),
  categoryRates: new Map([['cat-1', dec(110)]]),
  feePrices: new Map([['fee-1', dec(7)]]),
  priceGroupRate: null,
};

const task = (line_items: CopySourceLine[]): CopySourceTask => ({
  title: 'Service',
  cost_bearer: null,
  line_items,
});

const itemsOf = (lines: CopySourceLine[]) =>
  buildCopyTasks([task(lines)], null, prices).flatMap((copy) =>
    copy.lines.map((entry) => entry.item),
  );

describe('buildCopyTasks (AUT-3893)', () => {
  it('takes the current category, fixed and fee price', () => {
    const items = itemsOf([
      line({ labor_category_id: 'cat-1' }),
      line({
        id: 'line-2',
        labor_operation_id: 'op-fixed',
        is_fixed_price: true,
      }),
      line({
        id: 'line-3',
        type: WorkshopLineItemType.FEE,
        standard_fee_id: 'fee-1',
      }),
    ]);

    expect(items.map((item) => item.unitPrice)).toEqual([110, 150, 7]);
  });

  it('leaves article parts to the server and keeps manual and package prices', () => {
    const part = {
      type: WorkshopLineItemType.PART,
      catalog_item_id: 'cat-item',
    };
    const [priced, manual, packaged] = itemsOf([
      line({ ...part, price_source: PriceSource.COMMON_PRICE }),
      line({
        ...part,
        id: 'line-2',
        price_source: PriceSource.MANUAL,
        gross_unit_price: dec(96),
      }),
      line({
        id: 'line-3',
        package_version_id: 'pkg',
        labor_category_id: 'cat-1',
      }),
    ]);

    expect(priced.priceSource).toBe(PriceSource.COMMON_PRICE);
    expect(manual).toMatchObject({ unitPrice: 80, grossUnitPrice: 96 });
    expect(manual.priceSource).toBeUndefined();
    expect(packaged.unitPrice).toBe(80);
  });

  it('leaves out deductions, linked core lines, automatic fees and cancelled parts', () => {
    expect(
      itemsOf([
        line({ deduction_reason: 'Kulanz' }),
        line({ id: 'line-2', linked_line_id: 'line-1' }),
        line({ id: 'line-3', standard_fee_auto: true }),
        line({
          id: 'line-4',
          type: WorkshopLineItemType.PART,
          part_execution_status: 'CANCELLED',
        }),
      ]),
    ).toEqual([]);
  });

  it('copies a sent version as sent: its quantities, its removed lines, nothing added later', () => {
    const sent = (source_line_id: string, quantity: string) => ({
      source_line_id,
      type: WorkshopLineItemType.LABOR,
      item_no: 'LAB',
      description: source_line_id,
      quantity,
      unit_price: '80.00',
    });
    const copies = buildCopyTasks(
      [task([line({ quantity: dec(5) }), line({ id: 'added-later' })])],
      [
        sent('line-1', '2.000'),
        sent('gone', '1.000'),
        sent('shop-supplies', '1'),
      ],
      prices,
    );

    expect(
      copies.flatMap((copy) =>
        copy.lines.map(({ item }) => [item.description, item.qty]),
      ),
    ).toEqual([
      ['Service', 2],
      ['gone', 1],
    ]);
  });

  it('takes no current price where there is none or the billing mode changed', () => {
    expect(currentPriceOf(line(), prices)).toBeNull();
    expect(
      currentPriceOf(line({ labor_operation_id: 'op-fixed' }), prices),
    ).toBeNull();
    expect(
      currentPriceOf(line({ type: WorkshopLineItemType.PART }), prices),
    ).toBeNull();
  });

  it('drops references to operations and fees that no longer exist', () => {
    const item = toItem(
      line({
        labor_operation_id: 'gone',
        standard_fee_id: 'gone',
        standard_aw: dec(3),
        gross_unit_price: dec(96),
      }),
      dec(4),
      prices,
    );

    expect(item).toMatchObject({
      qty: 4,
      unitPrice: 80,
      grossUnitPrice: 96,
      standardAw: 3,
    });
    expect(item.laborOperationId).toBeUndefined();
    expect(item.standardFeeId).toBeUndefined();
  });

  it('copies the original quantity of a goodwill line, not the split share of the sent version', () => {
    const copies = buildCopyTasks(
      [
        task([
          line({
            quantity: dec(4),
            unit_price: dec(19.99),
            cost_bearer: 'GOODWILL',
            customer_share_pct: dec(50),
          }),
        ]),
      ],
      [
        {
          source_line_id: 'line-1',
          type: WorkshopLineItemType.LABOR,
          item_no: 'LAB',
          description: 'Service',
          quantity: '1.000',
          unit_price: '39.98',
        },
      ],
      prices,
    );

    expect(copies[0].lines[0].item.qty).toBe(4);
    expect(copies[0].lines[0].previous.toFixed(2)).toBe('19.99');
  });

  it('leaves out a removed deduction and numbers a part request without a number', () => {
    const removed = {
      source_line_id: 'gone',
      type: WorkshopLineItemType.FEE,
      item_no: 'B-DED',
      description: 'Bonus card',
      quantity: '1.000',
      unit_price: '-20.00',
    };
    const copies = buildCopyTasks(
      [task([line({ type: WorkshopLineItemType.PART, item_no: '' })])],
      null,
      prices,
    );

    expect(copies[0].lines[0].item.itemNo).toBe('-');
    expect(buildCopyTasks([task([])], [removed], prices)).toEqual([]);
  });

  it('leaves out the negative rounding line of a fixed-price package', () => {
    const items = itemsOf([
      line({ quantity: dec(3), unit_price: dec(16.67) }),
      line({
        id: 'line-2',
        type: WorkshopLineItemType.FEE,
        item_no: 'PACKAGE',
        quantity: dec(1),
        unit_price: dec(-0.01),
        package_version_id: 'pkg',
      }),
    ]);

    expect(items.map((item) => item.itemNo)).toEqual(['LAB']);
  });

  it('takes a EUR discount per unit off the price it compares (AUT-3889)', () => {
    const copies = buildCopyTasks(
      [
        task([
          line({
            line_discount_type: 'FLAT_AMOUNT',
            line_discount_value: dec(50),
          }),
        ]),
      ],
      null,
      prices,
    );

    // 2 x 80 - 50 = 55 per unit
    expect(copies[0].lines[0].previous.toFixed(2)).toBe('55.00');
  });
});
