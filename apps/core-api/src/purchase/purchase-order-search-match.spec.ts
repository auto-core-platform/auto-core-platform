import { describe, expect, it } from 'vitest';
import {
  compactSearchText,
  matchFuzzy,
  matchLiteral,
} from './purchase-order-search-match.js';

const FIELDS = [
  { value: 'PO-2026-0002', visible: true },
  { value: 'Mahle Parts', visible: true },
  { value: 'VEND-MAH' },
  { value: 'KD-77123' },
  { value: 'OF-1007-MAH' },
  { value: 'Oil Filter' },
  { value: 'LS-4711' },
  { value: 'WO-2026-0070' },
  { value: 'W-123UA' },
];

describe('purchase order search rules (AUT-3296)', () => {
  it.each([
    ['PO-2026-0002', null],
    ['PO 2026 0002', null],
    ['PO20260002', null],
    ['po-2026-0002', null],
    ['Parts Mahle', null],
    ['W-123UA', 'W-123UA'],
    ['w123ua', 'W-123UA'],
    ['WO-2026-0070', 'WO-2026-0070'],
    ['LS-4711', 'LS-4711'],
    ['ls 4711', 'LS-4711'],
    ['Oil Filter', 'Oil Filter'],
    ['VEND-MAH', 'VEND-MAH'],
    ['KD-77123', 'KD-77123'],
    ['OF1007MAH', 'OF-1007-MAH'],
    ['mahle LS-4711', 'LS-4711'],
  ])('WHEN "%s" is searched THEN it matches, why: %s', (query, reason) => {
    expect(matchLiteral(query, FIELDS)?.reason).toBe(reason);
  });

  it('WHEN a typo is searched THEN only the similarity match finds it', () => {
    expect(matchLiteral('Mahel', FIELDS)).toBeNull();
    expect(matchFuzzy('Mahel', FIELDS)).toEqual({
      tier: 'fuzzy',
      reason: null,
    });
    expect(matchFuzzy('oil filtr', FIELDS)).not.toBeNull();
  });

  it.each(['PO-2026-0003', 'LS-4712', 'Bosch', 'Mahel 9999', 'Mxhxl', '#'])(
    'WHEN "%s" is searched THEN neither literal nor similarity matching hits',
    (query) => {
      expect(matchLiteral(query, FIELDS)).toBeNull();
      expect(matchFuzzy(query, FIELDS)).toBeNull();
    },
  );

  it('WHEN hits differ THEN exact ranks over prefix, contains and word order', () => {
    expect(matchLiteral('LS-4711', FIELDS)?.tier).toBe('exact');
    expect(matchLiteral('PO-2026', FIELDS)?.tier).toBe('prefix');
    expect(matchLiteral('4711', FIELDS)?.tier).toBe('contains');
    expect(matchLiteral('parts mahle', FIELDS)?.tier).toBe('words');
  });

  it('folds umlauts and drops separators', () => {
    expect(compactSearchText('Öl-Filter / GRÖSSER')).toBe('olfiltergrosser');
  });

  it.each([
    ['PO-2026-0106', 'PO-106'],
    ['PO-2026-0106', 'PO 106'],
    ['PO-2026-0106', 'po/106'],
    ['DO-E 123', 'DOE123'],
    ['DO-E 123', 'do-e123'],
    ['DOE123', 'DO-E 123'],
    ['GU-EL 12', 'GUEL12'],
    ['Größer', 'groesser'],
  ])(
    'WHEN %s is searched as "%s" THEN separators do not decide',
    (value, query) => {
      expect(matchLiteral(query, [{ value }])).not.toBeNull();
    },
  );

  it.each([
    ['PO-2026-0261', 'PO-2026-0260'],
    ['PO-2026-0261', 'PO 2026 0260'],
    ['PO-2026-1000', 'PO-2026-0261'],
    ['PO-2026-0200', 'PO-2026-2602'],
    ['WO-2026-0261', 'WO-2026-0260'],
    ['LS-2101', 'LS-10-1'],
    ['LS-2101', 'LS 10 1'],
    ['PO-2026-0001', 'PO 2026 2026'],
    ['PO-2026-0261', '0260'],
  ])(
    'WHEN only another number is %s THEN "%s" does not match it',
    (value, query) => {
      expect(matchLiteral(query, [{ value }])).toBeNull();
    },
  );

  it.each(['%', '_'])(
    'WHEN the input is only "%s" THEN it is looked up as written',
    (symbol) => {
      expect(matchLiteral(symbol, [{ value: 'PCT-%_1' }])).not.toBeNull();
      expect(matchLiteral(symbol, [{ value: 'PO-2026-0002' }])).toBeNull();
    },
  );

  it.each([
    ['Ölfilter', 'Filter Öl'],
    ['Ölfilter', 'Öl Filter'],
    ['W-123UA', 'W 123 UA'],
    ['W-123UA', 'UA 123'],
  ])(
    'WHEN two words lie in one part of %s THEN "%s" matches',
    (value, query) => {
      expect(matchLiteral(query, [{ value }])).not.toBeNull();
    },
  );

  it('WHEN a hyphenated number has parts in different values THEN it does not match', () => {
    expect(
      matchLiteral('PO-4711', [
        { value: 'PO-2026-0002' },
        { value: 'LS-4711' },
      ]),
    ).toBeNull();
  });
});
