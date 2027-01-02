import { describe, expect, it } from 'vitest';
import {
  mergeAnswerRows,
  parseAnswerAmount,
  parseWarrantyAnswers,
} from './warranty-answer.parse.js';
import {
  missingWarrantyFields,
  normalizeWarrantyData,
  type WarrantyFieldContext,
} from './warranty-claim.data.js';
import type { WarrantyBrandConfig } from './warranty-field.catalog.js';
import { warrantyCsvFormatter } from './warranty-transfer.formatter.js';

const config: WarrantyBrandConfig = {
  fields: [
    { key: 'failureDate', required: false },
    { key: 'partFittedMileage', required: false },
    { key: 'vin', required: true },
  ],
  shares: {},
  maxAmounts: {},
};

const columns = {
  numberColumn: 'Nr',
  statusColumn: 'Status',
  approvedValues: ['OK'],
  rejectedValues: ['Nein'],
};

describe('warranty claim values (AUT-4583)', () => {
  it('drops blank values and keeps readable ones', () => {
    expect(
      normalizeWarrantyData(
        { failureDate: ' 2026-02-28 ', partFittedMileage: '' },
        config,
      ),
    ).toEqual({ failureDate: '2026-02-28' });
  });

  it.each([
    [{ failureDate: '2026-02-30' }],
    [{ partFittedMileage: '12a' }],
    [{ vin: 'typed although ACP knows it' }],
    [{ faultCode: 'not asked by this brand' }],
  ])('refuses %o', (input) => {
    expect(() => normalizeWarrantyData(input, config)).toThrow();
  });

  it('refuses every value when the brand has no setting', () => {
    expect(() =>
      normalizeWarrantyData({ failureDate: '2026-02-28' }, null),
    ).toThrow();
  });
});

const context = (
  technician: string,
  data: WarrantyFieldContext['data'] = {},
): WarrantyFieldContext => ({
  known: {
    vin: 'VIN',
    firstRegistration: '',
    orderNumber: 'WO-1',
    mileage: '',
    technician,
    advisor: '',
    repairStart: '',
    repairEnd: '',
  },
  data,
  lines: [],
  causingPartLineItemId: null,
  mainLabourLineItemId: null,
  complaint: null,
  causeCorrection: null,
  claimedAmountNet: null,
  photoCount: 0,
});

describe('warranty rules on every value (AUT-4583)', () => {
  const rules = (fields: WarrantyBrandConfig['fields']) => ({
    fields,
    shares: {},
    maxAmounts: {},
  });

  it('reports a filled-in value over the length like a missing one', () => {
    const limited = rules([
      { key: 'technician', required: false, maxLength: 5 },
    ]);
    expect(missingWarrantyFields(limited, context('Anna Beispiel'))).toEqual([
      'technician',
    ]);
    expect(missingWarrantyFields(limited, context('Anna'))).toEqual([]);
  });

  it('reports a saved code that left the code list', () => {
    const narrowed = rules([
      { key: 'faultCode', required: true, codes: ['F200'] },
    ]);
    expect(
      missingWarrantyFields(narrowed, context('', { faultCode: 'F100' })),
    ).toEqual(['faultCode']);
  });
});

describe('warranty answer rows (AUT-4583)', () => {
  const row = (number: string, amount: string) => ({
    number,
    outcome: 'APPROVED' as const,
    amount,
    reason: null,
  });

  it('counts equal rows once and applies nothing of a contradicting number', () => {
    expect(
      mergeAnswerRows([
        row('A', '1.00'),
        row('A', '1.00'),
        row('B', '1.00'),
        row('B', '2.00'),
      ]),
    ).toEqual({ rows: [row('A', '1.00')], conflicting: ['B'] });
  });
});

describe('warranty answer file (AUT-4583)', () => {
  it.each([
    ['1.250,50', '1250.50'],
    ['1,250.50', '1250.50'],
    ['1250 €', '1250.00'],
    ['', null],
    ['abc', undefined],
    ['2000000', undefined],
  ])('reads the amount %j', (raw, amount) => {
    expect(parseAnswerAmount(raw)).toBe(amount);
  });

  it('reads the assigned columns and marks an unassigned status', () => {
    const file = Buffer.from('nr;STATUS\nA1;ok\nA2;offen\n;ok\n');
    expect(parseWarrantyAnswers(file, columns)).toEqual([
      { number: 'A1', outcome: 'APPROVED', amount: null, reason: null },
      { number: 'A2', outcome: null, amount: null, reason: null },
    ]);
  });

  it('refuses a file without an assigned column', () => {
    expect(() =>
      parseWarrantyAnswers(Buffer.from('x;y\n1;2\n'), columns),
    ).toThrow('no column "Nr"');
  });
});

describe('warranty claim file (AUT-4583)', () => {
  it('keeps the column order, quotes separators and neutralizes formulas', () => {
    const file = warrantyCsvFormatter.render(
      [['=1+1', 'a;b']],
      [{ header: 'Eins' }, { header: 'Zwei' }],
    );
    expect(file.content.toString('utf8')).toBe(
      '\uFEFFEins;Zwei\r\n\'=1+1;"a;b"\r\n',
    );
    expect(warrantyCsvFormatter.extension([])).toBe('csv');
  });
});
