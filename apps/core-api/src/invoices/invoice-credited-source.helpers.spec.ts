import { describe, expect, it } from 'vitest';
import { CostBearer, DiscountType, Prisma } from '@prisma/client';
import {
  discountAfterRefresh,
  flatDiscountFits,
  takeOverFromCredited,
} from './invoice-credited-source.helpers.js';

type Params = Parameters<typeof takeOverFromCredited>[0];
type OrderInvoice = NonNullable<Params['order']['invoices']>[number];

const D = (value: number | string) => new Prisma.Decimal(value);

const line = (id: string | undefined, net: number | string = 100) => ({
  id,
  quantity: D(1),
  unit_price: D(net),
  tax_rate: D(20),
});

const percent = (value: number) => ({
  global_discount_type: DiscountType.PERCENTAGE,
  global_discount_value: D(value),
});

const flat = (value: number, targetGross?: number) => ({
  global_discount_type: DiscountType.FLAT_AMOUNT,
  global_discount_value: D(value),
  ...(targetGross ? { global_discount_target_gross: D(targetGross) } : {}),
});

/** An invoice with these lines; `day` is when it was credited in full, null: it still counts. */
function invoice(
  id: string,
  day: number | null,
  lineIds: string[],
  extra: Partial<OrderInvoice> = {},
): OrderInvoice {
  return {
    id,
    invoice_number: `R-${id}`,
    cost_bearer: CostBearer.CUSTOMER,
    fully_credited_at: day === null ? null : new Date(Date.UTC(2027, 0, day)),
    items: lineIds.map((lineId) => ({ workshop_task_line_item_id: lineId })),
    ...extra,
  };
}

function take(
  invoices: OrderInvoice[],
  lines: Params['lines'],
  extra: Partial<Pick<Params, 'bearer' | 'groups'>> = {},
) {
  return takeOverFromCredited({
    order: { invoices },
    bearer: CostBearer.CUSTOMER,
    lines,
    groups: [],
    ...extra,
  });
}

describe('takeOverFromCredited (AUT-4829)', () => {
  it('gives the total of the credited invoice again', () => {
    const lines = [{ ...line('l1', '133.76'), tax_rate: D(19) }];

    const plain = take([], lines);
    const result = take([invoice('1', 1, ['l1'], percent(10))], lines);

    expect(plain.totals.totalGross.toFixed(2)).toBe('159.17');
    expect(result.totals.totalNet.toFixed(2)).toBe('120.38');
    expect(result.totals.totalTax.toFixed(2)).toBe('22.87');
    expect(result.totals.totalGross.toFixed(2)).toBe('143.25');
    expect(result.takenOver).toEqual({
      ...percent(10),
      discount_source_invoice_id: '1',
    });
    expect(result.discountTakeover).toEqual({
      invoice_number: 'R-1',
      type: DiscountType.PERCENTAGE,
      value: '10.00',
      taken_over: true,
    });
  });

  it('takes nothing after a partial credit note, also for the same line', () => {
    const result = take(
      [invoice('1', null, ['l1'], { ...percent(10), notes: 'Danke' })],
      [line('l1')],
    );

    expect(result.takenOver).toEqual({});
    expect(result.discountTakeover).toBeUndefined();
    expect(result.totals.totalNet.toFixed(2)).toBe('100.00');
  });

  it('takes nothing for lines that were on no credited invoice', () => {
    const credited = invoice('1', 1, ['l1'], percent(10));

    const result = take([credited], [line('l2'), line(undefined)]);

    expect(result.takenOver).toEqual({});
    expect(result.totals.totalNet.toFixed(2)).toBe('200.00');
  });

  describe('amount', () => {
    it.each([
      ['below', 40, '60.00'],
      ['equal to', 100, '0.00'],
    ])('is taken over when it is %s the new net sum', (_name, value, net) => {
      const source = invoice('1', 1, ['l1'], flat(value));

      const result = take([source], [line('l1')]);

      expect(result.takenOver).toEqual({
        ...flat(value),
        discount_source_invoice_id: '1',
      });
      expect(result.totals.totalNet.toFixed(2)).toBe(net);
    });

    it('is left out when it is above the new net sum, and the hint says so', () => {
      const source = invoice('1', 1, ['l1'], flat(100.01));

      const result = take([source], [line('l1')]);

      expect(result.takenOver).toEqual({ discount_source_invoice_id: '1' });
      expect(result.totals.totalNet.toFixed(2)).toBe('100.00');
      expect(result.discountTakeover).toEqual({
        invoice_number: 'R-1',
        type: DiscountType.FLAT_AMOUNT,
        value: '100.01',
        taken_over: false,
      });
    });

    it('keeps the agreed final price', () => {
      const source = invoice('1', 1, ['l1'], flat(16.67, 100.01));

      const result = take([source], [line('l1')]);

      expect(result.takenOver.global_discount_target_gross).toEqual(D(100.01));
      expect(result.totals.totalGross.toFixed(2)).toBe('100.01');
    });

    it('goes to neither draft when the credited lines are now on two', () => {
      const bearer = CostBearer.WARRANTY;
      const source = invoice('1', 1, ['l1', 'l2'], {
        ...flat(50),
        cost_bearer: bearer,
      });
      const groups = [
        { costBearer: bearer, lines: [line('l1')] },
        { costBearer: bearer, lines: [line('l2')] },
      ];

      const drafts = groups.map(({ lines }) =>
        take([source], lines, { bearer, groups }),
      );

      for (const draft of drafts) {
        expect(draft.takenOver).toEqual({ discount_source_invoice_id: '1' });
        expect(draft.discountTakeover?.taken_over).toBe(false);
        expect(draft.totals.totalNet.toFixed(2)).toBe('100.00');
      }
    });

    it('is not used again when a live invoice already bills one of the lines', () => {
      const source = invoice('1', 1, ['l1', 'l2'], flat(50));
      const live = invoice('2', null, ['l1'], flat(50));

      const result = take([source, live], [line('l2')]);

      expect(result.takenOver).toEqual({ discount_source_invoice_id: '1' });
      expect(result.totals.totalNet.toFixed(2)).toBe('100.00');
    });

    it('is not used again when a later invoice with one of the lines was credited too', () => {
      const source = invoice('1', 1, ['l1', 'l2'], flat(50));
      const later = invoice('2', 2, ['l1'], flat(50));

      const result = take([source, later], [line('l2')]);

      expect(result.takenOver).toEqual({ discount_source_invoice_id: '1' });
    });
  });

  describe('split invoicing', () => {
    it('reads only invoices of the same cost bearer', () => {
      const invoices = [
        invoice('1', 1, ['l1'], percent(10)),
        invoice('2', 2, ['l1'], {
          ...percent(20),
          cost_bearer: CostBearer.GOODWILL,
        }),
      ];

      const customer = take(invoices, [line('l1')]);
      const goodwill = take(invoices, [line('l1')], {
        bearer: CostBearer.GOODWILL,
      });

      expect(customer.takenOver.discount_source_invoice_id).toBe('1');
      expect(goodwill.takenOver.discount_source_invoice_id).toBe('2');
      expect(goodwill.totals.totalNet.toFixed(2)).toBe('80.00');
    });

    it('keeps two warranty payers apart by their lines', () => {
      const bearer = CostBearer.WARRANTY;
      const invoices = [
        invoice('1', 1, ['l1'], { ...percent(10), cost_bearer: bearer }),
        invoice('2', 2, ['l2'], { ...flat(30), cost_bearer: bearer }),
      ];
      const groups = [
        { costBearer: bearer, lines: [line('l1')] },
        { costBearer: bearer, lines: [line('l2')] },
      ];

      const nets = groups.map(({ lines }) =>
        take(invoices, lines, { bearer, groups }).totals.totalNet.toFixed(2),
      );

      expect(nets).toEqual(['90.00', '70.00']);
    });
  });

  describe('second credit round', () => {
    it('takes the newest invoice of the line', () => {
      const result = take(
        [
          invoice('1', 1, ['l1'], percent(10)),
          invoice('2', 2, ['l1'], flat(20)),
        ],
        [line('l1')],
      );

      expect(result.takenOver).toEqual({
        ...flat(20),
        discount_source_invoice_id: '2',
      });
      expect(result.totals.totalNet.toFixed(2)).toBe('80.00');
    });

    it('takes no discount when the newest invoice had none', () => {
      const result = take(
        [invoice('2', 2, ['l1']), invoice('1', 1, ['l1'], percent(10))],
        [line('l1')],
      );

      expect(result.takenOver).toEqual({});
      expect(result.discountTakeover).toBeUndefined();
    });
  });

  describe('lines of several credited invoices', () => {
    const lines = [line('l1'), line('l2')];

    it('takes a percentage they share and names the newest', () => {
      const result = take(
        [
          invoice('1', 1, ['l1'], percent(10)),
          invoice('2', 2, ['l2'], percent(10)),
        ],
        lines,
      );

      expect(result.takenOver).toEqual({
        ...percent(10),
        discount_source_invoice_id: '2',
      });
      expect(result.totals.totalNet.toFixed(2)).toBe('180.00');
    });

    it.each([
      ['different percentages', percent(10), percent(5), '2'],
      ['the same amount', flat(10), flat(10), '2'],
      ['a discount on one only', percent(10), {}, '1'],
    ])('takes none with %s', (_name, first, second, linked) => {
      const result = take(
        [invoice('1', 1, ['l1'], first), invoice('2', 2, ['l2'], second)],
        lines,
      );

      expect(result.takenOver).toEqual({ discount_source_invoice_id: linked });
      expect(result.discountTakeover?.taken_over).toBe(false);
      expect(result.totals.totalNet.toFixed(2)).toBe('200.00');
    });
  });

  it('copies the newest customer text, also without a discount', () => {
    const result = take(
      [
        invoice('1', 1, ['l1'], { notes: 'Danke' }),
        invoice('2', 2, ['l2'], { notes: ' ' }),
      ],
      [line('l1'), line('l2')],
    );

    expect(result.takenOver).toEqual({ notes: 'Danke' });
  });
});

describe('flatDiscountFits', () => {
  it('compares with the net sum after line discounts', () => {
    const lines = [
      {
        ...line('l1'),
        line_discount_type: DiscountType.PERCENTAGE,
        line_discount_value: D(10),
      },
    ];

    expect(flatDiscountFits(D(90), lines)).toBe(true);
    expect(flatDiscountFits(D('90.01'), lines)).toBe(false);
  });
});

describe('discountAfterRefresh', () => {
  const linked = { discount_source_invoice_id: '1' };

  it('drops a taken-over amount that no longer fits', () => {
    expect(
      discountAfterRefresh({ ...flat(110, 12), ...linked }, [line('l1')]),
    ).toEqual({ type: null, value: null, targetGross: null, dropped: true });
  });

  it.each([
    ['an amount the user typed', flat(110)],
    ['a taken-over amount that fits', { ...flat(100), ...linked }],
    ['a taken-over percentage', { ...percent(10), ...linked }],
  ])('keeps %s', (_name, draft) => {
    expect(discountAfterRefresh(draft, [line('l1')])).toEqual({
      type: draft.global_discount_type,
      value: draft.global_discount_value,
      targetGross: null,
      dropped: false,
    });
  });
});
