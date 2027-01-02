import { describe, expect, it } from 'vitest';
import {
  assertKnownImportOptions,
  normalizeImportOptions,
  resolveCutoverDate,
} from './import-options.util.js';
import type { MigrationManifest } from './migration-manifest.types.js';

describe('resolveCutoverDate (AUT-4307)', () => {
  const manifest = { cutover_date: '2026-12-31' } as MigrationManifest;

  it('takes a valid option without a manifest', () => {
    expect(resolveCutoverDate('2028-02-29')).toBe('2028-02-29');
    expect(resolveCutoverDate(undefined)).toBeUndefined();
  });

  it('takes the manifest date, also when the option repeats it', () => {
    expect(resolveCutoverDate(undefined, manifest)).toBe('2026-12-31');
    expect(resolveCutoverDate('2026-12-31', manifest)).toBe('2026-12-31');
  });

  it.each([
    '2027-02-29',
    '31.12.2026',
    '2026-12-31T00:00:00Z',
    ' 2026-12-31',
    '',
    null,
    20261231,
  ])('refuses %o with its own code', (value) => {
    expect(() => resolveCutoverDate(value)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'IMPORT_INVALID_CUTOVER_DATE',
        }),
      }),
    );
  });

  it('refuses a date that contradicts the manifest', () => {
    expect(() => resolveCutoverDate('2026-12-30', manifest)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'IMPORT_CUTOVER_DATE_CONFLICT',
        }),
      }),
    );
  });
});

describe('assertKnownImportOptions (AUT-4307)', () => {
  it('names every unknown key, also keys only the server sets', () => {
    expect(() =>
      assertKnownImportOptions({
        update_existing: true,
        cutoverDate: '2026-12-31',
        stock_value_control: '1.00',
      }),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'IMPORT_UNKNOWN_OPTIONS',
          options: 'cutoverDate, stock_value_control',
        }),
      }),
    );
  });

  it('does not take an inherited name for a known key', () => {
    expect(() =>
      assertKnownImportOptions(JSON.parse('{"toString":1}') as object),
    ).toThrow();
  });

  it('accepts every key the normalizer can keep', () => {
    const everything = {
      update_existing: true,
      fill_empty_only: true,
      allow_missing_vin: true,
      invalid_vat_as_error: true,
      create_new_catalog_items: true,
      accept_all_price_jumps: true,
      accepted_row_numbers: [1],
      use_as_part_price: true,
      brand_id: 1,
      confirm_unbranded_brand: true,
      rrp_is_net: true,
      accept_all_price_losses: true,
      accepted_loss_row_numbers: [1],
      price_jump_threshold_percent: 10,
      vendor_id: 'v',
      ambiguous_number_reading: 'decimal' as const,
      labor_make_prefixes: {},
      include_returned_history: true,
      allow_bin_label_only: false,
      missing_bin_mode: 'default_location' as const,
      default_location_code: 'A',
      open_order_quotes: 'draft_estimate' as const,
      open_order_quotes_from: '2026-01-01',
      open_order_reimport_cancelled: true,
      open_order_tax_codes: { A: 20 },
      gdpr_activity_filter: true,
    };
    expect(Object.keys(normalizeImportOptions(everything)).sort()).toEqual(
      Object.keys(everything).sort(),
    );
    expect(() =>
      assertKnownImportOptions({ ...everything, migration_manifest: {} }),
    ).not.toThrow();
  });
});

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
    'WHEN the cut-off %o is no day THEN quotes stay out',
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
    'reads the choice to import cancelled orders again %o as %o',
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
