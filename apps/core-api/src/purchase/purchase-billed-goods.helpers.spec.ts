import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';

import {
  billedNotReceived,
  findBillDifferences,
  missingQuantity,
  openExpectedCredit,
  resolveDifferenceChoices,
  type DifferenceLine,
  type DifferenceOrderItem,
} from './purchase-billed-goods.helpers.js';
import { toBilledGoodsDetail } from './purchase-billed-goods.view.js';

const d = (value: number) => new Prisma.Decimal(value);

const line = (
  id: string,
  quantity: number,
  price = 10,
  itemId: string | null = 'item',
): DifferenceLine => ({
  id,
  purchase_order_item_id: itemId,
  description: 'Filter',
  quantity: d(quantity),
  unit_price: d(price),
  tax_rate: d(20),
});

const item = (
  received: number,
  billedByOthers = 0,
  status: DifferenceOrderItem['purchase_order']['status'] = 'PARTIAL',
): DifferenceOrderItem => ({
  id: 'item',
  quantity_received: d(received),
  purchase_invoice_lines: billedByOthers
    ? [{ quantity: d(billedByOthers) }]
    : [],
  unit_cost: d(10),
  purchase_order: { status },
});

const items = (value: DifferenceOrderItem) => new Map([['item', value]]);

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return (error as { response: { code: string } }).response.code;
  }
  return undefined;
};

describe('billed goods (AUT-4594)', () => {
  it('finds the quantity not delivered and the price above the order', () => {
    const [difference] = findBillDifferences(
      [line('a', 10, 11)],
      items(item(6)),
    );

    expect(difference.shortageQuantity.toString()).toBe('4');
    expect(difference.priceExcess.toString()).toBe('10');
    expect(difference.goodsCanFollow).toBe(true);
  });

  it('finds nothing for delivered goods at the order price or below', () => {
    expect(
      findBillDifferences(
        [line('a', 6, 9), line('free', 1, 5, null)],
        items(item(6)),
      ),
    ).toEqual([]);
  });

  it('does not compare the bill price with an estimated cost', () => {
    const estimated = { ...item(10), cost_estimated: true };

    expect(findBillDifferences([line('a', 10, 11)], items(estimated))).toEqual(
      [],
    );
  });

  it('does not count what another posted or paid bill already billed as delivered', () => {
    const [difference] = findBillDifferences([line('a', 4)], items(item(6, 6)));

    expect(difference.shortageQuantity.toString()).toBe('4');
  });

  it('counts its own lines only while no other bill is posted (AUT-4717)', () => {
    // `quantity_invoiced` also holds other drafts, so it must not be read.
    const delivered = { ...item(10), quantity_invoiced: d(30) };

    expect(findBillDifferences([line('a', 10)], items(delivered))).toEqual([]);
  });

  it('gives back the complained pieces another bill released (AUT-4717)', () => {
    const released = {
      ...item(6),
      purchase_invoice_lines: [{ quantity: d(10), released_quantity: d(4) }],
    };

    expect(findBillDifferences([line('a', 4)], items(released))[0]).toEqual(
      expect.objectContaining({ shortageQuantity: d(4) }),
    );
  });

  it('refuses a missing choice, and "goods follow" on a closed order', () => {
    expect(
      codeOf(() =>
        resolveDifferenceChoices([line('a', 10)], items(item(6)), []),
      ),
    ).toBe('PURCHASE_INVOICE_DIFFERENCE_CHOICE_REQUIRED');
    expect(
      codeOf(() =>
        resolveDifferenceChoices(
          [line('a', 10)],
          items(item(6, 0, 'CANCELLED')),
          [{ purchaseOrderItemId: 'item', shortageChoice: 'GOODS_FOLLOW' }],
        ),
      ),
    ).toBe('PURCHASE_INVOICE_GOODS_WILL_NOT_FOLLOW');
  });

  it('puts the shortage on the last lines and expects the gross credit of a complaint', () => {
    const updates = resolveDifferenceChoices(
      [line('a', 5, 11), line('b', 5, 11)],
      items(item(4)),
      [
        {
          purchaseOrderItemId: 'item',
          shortageChoice: 'COMPLAINT',
          priceChoice: 'COMPLAINT',
        },
      ],
    );

    expect(
      updates.map(({ lineId, data }) => [
        lineId,
        data.shortage_quantity.toString(),
        data.expected_credit.toString(),
      ]),
    ).toEqual([
      // Line b: 5 missing at 11 net; line a: 1 missing at 11, and 4 delivered ones 1 above the order price.
      ['b', '5', '66'],
      ['a', '1', '18'],
    ]);
  });

  it('expects no credit while the goods follow at the ordered price', () => {
    const [update] = resolveDifferenceChoices([line('a', 10)], items(item(6)), [
      { purchaseOrderItemId: 'item', shortageChoice: 'GOODS_FOLLOW' },
    ]);

    expect(update.data.expected_credit.toString()).toBe('0');
    expect(update.data.price_choice).toBeNull();
  });

  it('counts goods as missing only until they are received', () => {
    const order = (received: number) => ({
      quantity_received: received,
      purchase_invoice_lines: [{ quantity: 10 }],
    });
    const missing = (received: number) =>
      missingQuantity({
        shortage_quantity: 4,
        purchase_order_item: order(received),
      }).toString();

    expect([missing(6), missing(8), missing(10)]).toEqual(['4', '2', '0']);
    expect(billedNotReceived({}).toString()).toBe('0');
    expect(missingQuantity({ shortage_quantity: 4 }).toString()).toBe('0');
  });

  it('closes the expected credit by a note for the bill or an offset of a note without bill', () => {
    const bill = {
      id: 'bill',
      lines: [{ expected_credit: d(48) }],
    };
    const offset = (purchase_invoice_id: string | null, cancelled = false) => ({
      amount: 20,
      cancelled_at: cancelled ? new Date() : null,
      vendor_credit_note: { purchase_invoice_id },
    });

    expect(openExpectedCredit(bill).toString()).toBe('48');
    expect(
      openExpectedCredit({
        ...bill,
        vendorCreditNotes: [{ total_amount: 48 }],
        payments: [offset('bill')],
      }).toString(),
    ).toBe('0');
    expect(
      openExpectedCredit({
        ...bill,
        payments: [offset(null), offset(null, true), offset('other')],
      }).toString(),
    ).toBe('28');
  });

  it('shows differences on a draft only and keeps internal relations out of the answer', () => {
    const invoice = (status: string) => ({
      id: 'bill',
      status,
      vendorCreditNotes: [],
      lines: [
        {
          ...line('a', 10),
          line_total: d(120),
          shortage_quantity: d(4),
          purchase_order_item: item(6, status === 'DRAFT' ? 0 : 10),
        },
      ],
    });

    const draft = toBilledGoodsDetail(invoice('DRAFT'));
    expect(draft.differences).toEqual([
      expect.objectContaining({ shortageQuantity: '4', priceExcess: '0.00' }),
    ]);
    expect(draft.lines[0].purchase_order_item).not.toHaveProperty(
      'purchase_invoice_lines',
    );
    expect(draft).not.toHaveProperty('vendorCreditNotes');
    const posted = toBilledGoodsDetail(invoice('POSTED'));
    expect(posted.differences).toEqual([]);
    expect(posted.lines[0].missing_quantity).toBe('4');
  });
});
