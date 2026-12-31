import { describe, expect, it } from '@jest/globals';
import type {
  SupplierEInvoiceContent,
  SupplierEInvoiceContentLine,
} from './supplier-e-invoice-content.js';
import {
  type LineMatch,
  type MatchOrderLine,
  matchInvoiceLines,
  type MatchPool,
} from './supplier-e-invoice-match.js';

type OrderValues = {
  orders?: string[];
  notes?: string[];
  parts?: string[];
  chain?: string[];
  unit?: string;
};

const orderLine = (
  itemId: string,
  { orders = ['po1'], notes = [], parts = [], chain = [], unit }: OrderValues,
): MatchOrderLine => ({
  itemId,
  orderNumbers: new Set(orders),
  deliveryNotes: new Set(notes),
  partCodes: new Set(parts),
  chainCodes: new Set(chain),
  unit: unit ?? 'pcs',
});

const poolOf = (
  lines: MatchOrderLine[],
  known: { orders?: string[]; notes?: string[] } = {},
): MatchPool => ({
  lines,
  knownOrderNumbers: new Set([
    ...lines.flatMap((line) => [...line.orderNumbers]),
    ...(known.orders ?? []),
  ]),
  knownDeliveryNotes: new Set([
    ...lines.flatMap((line) => [...line.deliveryNotes]),
    ...(known.notes ?? []),
  ]),
});

const NO_LINE: SupplierEInvoiceContentLine = {
  no: 1,
  kind: 'ITEM',
  name: 'Teil',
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
};

function match(
  pool: MatchPool,
  line: Partial<SupplierEInvoiceContentLine>,
  head: Partial<SupplierEInvoiceContent> = {},
): LineMatch {
  const [result] = matchInvoiceLines(
    {
      orderNumber: null,
      deliveryNoteNumber: null,
      ...head,
      lines: [{ ...NO_LINE, ...line }],
    } as SupplierEInvoiceContent,
    pool,
  );
  return result;
}

const PART = { sellerPartNo: 'F-100' };
const LINKED = { itemId: 'a', isOpen: false, reason: null };
const a = orderLine('a', { parts: ['F100'] });

describe('matchInvoiceLines (AUT-4302)', () => {
  it('links the only order line with the part number', () => {
    const other = orderLine('b', { parts: ['G200'] });
    expect(match(poolOf([a, other]), PART)).toMatchObject(LINKED);
    expect(match(poolOf([a]), { gtin: 'f 100' })).toMatchObject(LINKED);
  });

  it.each([
    ['one order', { orders: ['po1'] }],
    ['two orders', { orders: ['po2'] }],
  ])('links nothing for two possible lines of %s', (_name, second) => {
    const lines = [a, orderLine('b', { ...second, parts: ['F100'] })];
    const expected = {
      itemId: null,
      isOpen: true,
      reason: 'SEVERAL',
      candidateItemIds: ['a', 'b'],
    };
    expect(match(poolOf(lines), PART)).toMatchObject(expected);
    expect(match(poolOf([...lines].reverse()), PART)).toMatchObject(expected);
  });

  it('narrows by delivery note and order number of the line', () => {
    const pool = poolOf([
      orderLine('a', { orders: ['po1'], notes: ['ls1'], parts: ['F100'] }),
      orderLine('b', { orders: ['po1'], notes: ['ls2'], parts: ['F100'] }),
      orderLine('c', { orders: ['po2'], notes: ['ls2'], parts: ['F100'] }),
    ]);
    expect(match(pool, { ...PART, deliveryNoteRefs: ['LS-1'] }).itemId).toBe(
      'a',
    );
    expect(match(pool, { ...PART, orderRefs: ['PO-2'] }).itemId).toBe('c');
    expect(
      match(pool, { ...PART, orderRefs: ['PO 1'], deliveryNoteRefs: ['LS-2'] })
        .itemId,
    ).toBe('b');
    expect(
      match(pool, { ...PART, orderRefs: ['PO-2'], deliveryNoteRefs: ['LS-1'] }),
    ).toMatchObject({
      itemId: null,
      isOpen: true,
      reason: 'CONTRADICTION',
      candidateItemIds: [],
    });
  });

  it('never falls over to another order', () => {
    expect(match(poolOf([a]), { ...PART, orderRefs: ['PO-9'] })).toMatchObject({
      itemId: null,
      isOpen: true,
      reason: 'REFERENCE_NOT_FOUND',
      candidateItemIds: [],
    });
    // The order of another site is known, but not open here.
    const pool = poolOf([a], { orders: ['po12345'] });
    expect(
      match(pool, { ...PART, note: 'Ihre Bestellung PO-12345.' }),
    ).toMatchObject({ itemId: null, reason: 'REFERENCE_NOT_FOUND' });
  });

  it('reads known numbers as whole words of five characters or more', () => {
    const pool = poolOf([
      orderLine('a', { orders: ['po12345'], parts: ['F100'] }),
      orderLine('b', { orders: ['po67890'], parts: ['F100'] }),
      orderLine('c', { orders: ['po1'], parts: ['G200'] }),
    ]);
    expect(match(pool, { ...PART, name: 'Filter (PO-12345)' }).itemId).toBe(
      'a',
    );
    expect(match(pool, { ...PART, name: 'Filter XPO-12345' }).reason).toBe(
      'SEVERAL',
    );
    expect(match(pool, { ...PART, name: 'Filter PO1' }).reason).toBe('SEVERAL');
  });

  it('uses the header only to narrow, never to open a line', () => {
    const pool = poolOf([
      a,
      orderLine('b', { orders: ['po2'], parts: ['F100'] }),
    ]);
    const head = { orderNumber: 'PO-2' };
    expect(match(pool, PART, head).itemId).toBe('b');
    // Freight or a deposit without any number does not block posting.
    expect(match(pool, { name: 'Fracht' }, head)).toMatchObject({
      itemId: null,
      isOpen: false,
      reason: 'NO_PART_NUMBER',
    });
    expect(match(poolOf([]), { name: 'Fracht' }, head).reason).toBeNull();
  });

  it('asks for a part number that no order line has', () => {
    const pool = poolOf([a, orderLine('b', { orders: ['po2'] })]);
    expect(match(pool, { sellerPartNo: 'PFAND' })).toMatchObject({
      isOpen: true,
      reason: 'PART_NOT_FOUND',
      candidateItemIds: [],
    });
    // Only the order number: a person chooses from this order.
    expect(match(pool, { orderRefs: ['PO-2'] })).toMatchObject({
      isOpen: true,
      reason: 'PART_NOT_FOUND',
      candidateItemIds: ['b'],
    });
    // A word is no part number.
    expect(match(pool, { sellerPartNo: 'Öl' }).reason).toBe('PART_NOT_FOUND');
  });

  it('uses the successor chain only without an exact hit', () => {
    const successor = orderLine('b', { parts: ['F200'], chain: ['F100'] });
    expect(match(poolOf([successor]), PART).itemId).toBe('b');
    expect(match(poolOf([successor, a]), PART).itemId).toBe('a');
  });

  it.each<[string, Partial<SupplierEInvoiceContentLine>, string]>([
    ['another unit', { unitCode: 'LTR' }, 'pcs'],
    ['an unknown unit', { unitCode: 'XPK' }, 'pcs'],
    ['no quantity', { quantity: null }, 'pcs'],
    ['too many decimals', { quantity: '0.0001' }, 'pcs'],
  ])('never links a line with %s', (_name, values, unit) => {
    const pool = poolOf([orderLine('a', { parts: ['F100'], unit })]);
    expect(match(pool, { ...PART, ...values })).toMatchObject({
      itemId: null,
      isOpen: true,
      reason: 'UNIT',
      candidateItemIds: ['a'],
    });
  });

  it('compares units after conversion', () => {
    const pool = poolOf([orderLine('a', { parts: ['F100'], unit: 'Liter' })]);
    expect(
      match(pool, { ...PART, quantity: '500', unitCode: 'MLT' }),
    ).toMatchObject(LINKED);
  });

  it.each<Partial<SupplierEInvoiceContentLine>>([
    { kind: 'CHARGE' },
    { kind: 'ALLOWANCE', netAmount: '-1.00' },
    { netAmount: '-10.00' },
  ])('leaves %j without an order', (values) => {
    expect(match(poolOf([a]), { ...PART, ...values })).toMatchObject({
      itemId: null,
      isOpen: false,
      reason: null,
    });
  });
});
