import { normalizeImportOptions } from './import-options.util.js';

describe('normalizeImportOptions for open orders', () => {
  const quotes = (options: object) => {
    const { open_order_quotes, open_order_quotes_from } =
      normalizeImportOptions(options);
    return [open_order_quotes, open_order_quotes_from];
  };
  const wanted = { open_order_quotes: 'draft_estimate' };

  it('keeps the choice and its cut-off day', () => {
    expect(quotes(wanted)).toEqual(['draft_estimate', undefined]);
    expect(quotes({ ...wanted, open_order_quotes_from: '2026-10-01' })).toEqual(
      ['draft_estimate', '2026-10-01'],
    );
  });

  it.each(['', '01.10.2026', '2026-02-30', 20261001])(
    'WHEN the cut-off %p is no day THEN quotes stay out',
    (from) => {
      expect(quotes({ ...wanted, open_order_quotes_from: from })).toEqual([
        undefined,
        undefined,
      ]);
    },
  );

  it.each([
    [true, true],
    ['true', undefined],
    [false, undefined],
  ])(
    'reads the choice to import cancelled orders again %p as %p',
    (value, kept) => {
      const options = { open_order_reimport_cancelled: value } as object;
      expect(
        normalizeImportOptions(options).open_order_reimport_cancelled,
      ).toBe(kept);
    },
  );

  it('keeps tax codes with a percentage and drops the rest', () => {
    const read = (value: unknown) =>
      normalizeImportOptions({ open_order_tax_codes: value } as object)
        .open_order_tax_codes;
    expect(
      read({ ' EXEMPT ': 0, R: 7, F: 5.5, A: '19', B: -1, C: 101, D: 7.123 }),
    ).toEqual({ EXEMPT: 0, R: 7, F: 5.5 });
    for (const value of [undefined, null, [19], 'VAT19', {}, { '': 19 }]) {
      expect(read(value)).toBeUndefined();
    }
  });

  it('ignores an unknown choice', () => {
    expect(quotes({ open_order_quotes: 'all' })).toEqual([
      undefined,
      undefined,
    ]);
  });
});
