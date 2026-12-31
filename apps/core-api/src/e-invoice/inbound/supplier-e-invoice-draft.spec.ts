import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import { lineNetAmount } from '../../common/utils/unit-price.js';
import type {
  SupplierEInvoiceContent,
  SupplierEInvoiceContentLine,
} from './supplier-e-invoice-content.js';
import { dueDateOf, skontoOf } from './supplier-e-invoice-draft.service.js';
import {
  buildDraftLines,
  type DraftLine,
  usableQuantity,
} from './supplier-e-invoice-draft.js';

const line = (
  no: number,
  values: Partial<SupplierEInvoiceContentLine>,
): SupplierEInvoiceContentLine => ({
  no,
  kind: 'ITEM',
  name: `Zeile ${no}`,
  description: null,
  note: null,
  sellerPartNo: null,
  buyerPartNo: null,
  gtin: null,
  quantity: '1',
  unitCode: 'H87',
  netAmount: '10.00',
  taxCategory: 'S',
  taxRate: '20',
  orderRefs: [],
  deliveryNoteRefs: [],
  chargeReasonCode: null,
  ...values,
});

const build = (...lines: Partial<SupplierEInvoiceContentLine>[]) =>
  buildDraftLines({
    lines: lines.map((values, index) => line(index + 1, values)),
  } as SupplierEInvoiceContent);

const netOf = (lines: DraftLine[]) =>
  lines
    .reduce(
      (sum, item) => sum.plus(lineNetAmount(item.quantity, item.unitPrice)),
      new Prisma.Decimal(0),
    )
    .toFixed(2);

describe('buildDraftLines (AUT-4302)', () => {
  it.each([
    ['300', '10.00', 0.0333, 1, 0.01],
    ['1000', '33.33', 0.0333, 1, 0.03],
    ['3000', '20.00', 0.0067, -1, 0.1],
  ])(
    'keeps the quantity %s for %s and adds the remainder',
    (quantity, netAmount, unitPrice, sign, remainder) => {
      const lines = build({ quantity, netAmount });
      expect(lines).toEqual([
        expect.objectContaining({
          eInvoiceLineNo: 1,
          quantity: Number(quantity),
          unitPrice,
        }),
        {
          eInvoiceLineNo: null,
          description: 'Rundung der Einzelpreise',
          quantity: sign,
          unitPrice: remainder,
          taxCode: 'DOMESTIC',
          taxRate: 20,
        },
      ]);
      expect(netOf(lines)).toBe(netAmount);
    },
  );

  it('adds one remainder per tax group, and none when it is zero', () => {
    const lines = build(
      { quantity: '3', netAmount: '10.00' },
      { quantity: '300', netAmount: '10.00' },
      { quantity: '300', netAmount: '10.00', taxRate: '10' },
    );
    expect(lines.slice(3).map(({ taxRate }) => taxRate)).toEqual([20, 10]);
    expect(build({ quantity: '4', netAmount: '10.00' })).toHaveLength(1);
  });

  it('keeps freight, deposit and allowance and the net of the file', () => {
    const lines = build(
      { netAmount: '100.00' },
      { name: 'Altteilpfand', netAmount: '15.00' },
      { kind: 'CHARGE', netAmount: '5.00', chargeReasonCode: 'FC' },
      { kind: 'ALLOWANCE', netAmount: '-3.00', quantity: null },
    );
    expect(netOf(lines)).toBe('117.00');
    expect(lines[1].costType).toBeUndefined();
    expect(lines[2].costType).toBe('FREIGHT');
    // The price is never negative; the quantity carries the sign.
    expect(lines[3]).toMatchObject({ quantity: -1, unitPrice: 3 });
  });

  it('uses quantity 1 when the quantity cannot stand on a bill', () => {
    expect(build({ quantity: '1.2345', netAmount: '10.00' })[0]).toMatchObject({
      quantity: 1,
      unitPrice: 10,
    });
  });

  it('describes a line without a name', () => {
    expect(build({ name: null })[0].description).toBe(
      'Position ohne Bezeichnung',
    );
    expect(build({ name: 'x'.repeat(600) })[0].description).toHaveLength(500);
  });
});

describe('usableQuantity (AUT-4302)', () => {
  it.each([
    ['500', 'MLT', 0.5, 'l'],
    ['250', 'CMT', 2.5, 'm'],
    ['1500', 'GRM', 1.5, 'kg'],
    ['4', 'C62', 4, 'pcs'],
    ['4', 'XPK', 4, null],
  ])('converts %s %s', (quantity, unitCode, expected, unit) => {
    const usable = usableQuantity({ quantity, unitCode });
    expect(usable?.quantity.toNumber()).toBe(expected);
    expect(usable?.unit).toBe(unit);
  });

  it.each([null, '0', '100000', '0.0001'])('refuses %s', (quantity) => {
    expect(usableQuantity({ quantity, unitCode: 'H87' })).toBeNull();
  });
});

describe('payment terms of a draft (AUT-4302)', () => {
  it.each([
    ['2027-02-01', 14, '2027-02-01'],
    ['2027-01-01', 14, '2027-01-29'],
    [null, null, '2027-02-14'],
  ])('due date from file %s and term %s', (fileDate, days, expected) => {
    expect(dueDateOf('2027-01-15', fileDate, { payment_term_days: days })).toBe(
      expected,
    );
  });

  it('takes Skonto only from the vendor', () => {
    const percent = new Prisma.Decimal(2);
    expect(
      skontoOf('2027-01-15', { skonto_days: 10, skonto_percent: percent }),
    ).toEqual({ skontoDeadline: '2027-01-25', skontoPercent: 2 });
    expect(
      skontoOf('2027-01-15', { skonto_days: null, skonto_percent: percent }),
    ).toEqual({});
  });
});
