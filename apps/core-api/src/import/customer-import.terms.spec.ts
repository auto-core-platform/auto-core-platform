import { describe, expect, it } from 'vitest';
import {
  keepsStoredBlock,
  planBlockUpdate,
  readCustomerTermsFields,
} from './customer-import.terms.js';
import type { ImportRowIssue } from './import.types.js';

const COLUMNS = [
  'salutation',
  'title',
  'title_suffix',
  'letter_salutation',
  'block_level',
  'block_reason',
  'payment_terms_days',
  'payment_terms_text',
  'payment_mode',
  'credit_limit',
];
const mapping = Object.fromEntries(COLUMNS.map((column) => [column, column]));

function read(record: Record<string, string>) {
  const issues: ImportRowIssue[] = [];
  const warnings: ImportRowIssue[] = [];
  const fields = readCustomerTermsFields(record, mapping, issues, warnings);
  return { fields, issues, warnings };
}

describe('readCustomerTermsFields', () => {
  it('reads every supplied column', () => {
    const result = read({
      salutation: 'ms',
      title: 'Dr.',
      title_suffix: 'MSc',
      letter_salutation: 'Liebe Frau Muster',
      block_level: 'ALL',
      block_reason: 'Offene Forderung',
      payment_terms_days: '0',
      payment_terms_text: 'Sofort netto',
    });
    expect(result.issues).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.fields).toEqual({
      salutation: 'MS',
      title: 'Dr.',
      title_suffix: 'MSc',
      letter_salutation: 'Liebe Frau Muster',
      block_level: 'ALL',
      block_reason: 'Offene Forderung',
      payment_terms_days: 0,
      payment_terms_text: 'Sofort netto',
    });
  });

  it('reads how the customer pays and the credit limit, with comma or point (AUT-4520)', () => {
    expect(read({ payment_mode: 'immediate', credit_limit: '2000,50' }).fields).toEqual({
      payment_mode: 'IMMEDIATE',
      credit_limit: 2000.5,
    });
    expect(read({ payment_mode: 'ON_ACCOUNT', credit_limit: '300.00' }).fields).toEqual({
      payment_mode: 'ON_ACCOUNT',
      credit_limit: 300,
    });
  });

  it('names an unknown payment value and a limit that is no amount (AUT-4520)', () => {
    const result = read({ payment_mode: 'bar', credit_limit: '-5' });
    expect(result.fields).toEqual({});
    expect(result.issues.map((issue) => issue.field)).toEqual(['payment_mode', 'credit_limit']);
  });

  it('returns nothing for empty cells', () => {
    expect(read({})).toEqual({ fields: {}, issues: [], warnings: [] });
  });

  it.each(['INVOICING', 'ALL'])(
    'requires a block_reason for %s',
    (block_level) => {
      expect(read({ block_level }).issues).toEqual([
        expect.objectContaining({
          code: 'IMPORT_VALUE_REQUIRED',
          field: 'block_reason',
        }),
      ]);
    },
  );

  it.each([
    ['salutation', 'Herr'],
    ['block_level', 'BLOCKED'],
    ['title', 'x'.repeat(61)],
    ['title_suffix', 'x'.repeat(61)],
    ['letter_salutation', 'Hallo\nFrau Muster'],
    ['payment_terms_days', '14.5'],
    ['payment_terms_days', '-1'],
    ['payment_terms_days', '366'],
    ['payment_terms_text', 'x'.repeat(1001)],
  ])('rejects an invalid %s (%o)', (field, value) => {
    expect(read({ [field]: value }).issues).toEqual([
      expect.objectContaining({ code: 'IMPORT_VALUE_INVALID', field }),
    ]);
  });

  it('names a block_reason without a block as not imported', () => {
    const result = read({ block_level: 'NONE', block_reason: 'Alt' });
    expect(result.fields).toEqual({ block_level: 'NONE' });
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'IMPORT_COLUMN_NOT_IMPORTED',
        params: { columns: 'block_reason' },
      }),
    ]);
  });
});

describe('planBlockUpdate', () => {
  const blocked = { block_level: 'ALL', block_reason: 'Stored' };
  const open = { block_level: 'NONE', block_reason: null };
  const invoicing = { block_level: 'INVOICING', block_reason: 'New' };

  it('sets a block on an unblocked customer, also with fill_empty_only', () => {
    expect(planBlockUpdate(open, invoicing, {})).toEqual(invoicing);
    expect(
      planBlockUpdate(open, invoicing, { fill_empty_only: true }),
    ).toEqual(invoicing);
  });

  it.each([{}, { block_level: 'NONE' }, invoicing])(
    'never removes or lowers a stored block (%o)',
    (payload) => {
      expect(planBlockUpdate(blocked, payload, {})).toEqual({});
    },
  );

  it('names a lower block as kept, but not an empty cell', () => {
    expect(keepsStoredBlock(blocked, invoicing)).toBe(true);
    expect(keepsStoredBlock(blocked, { block_level: 'NONE' })).toBe(true);
    expect(keepsStoredBlock(blocked, {})).toBe(false);
  });

  it('raises a block and changes its reason without fill_empty_only', () => {
    const stored = { block_level: 'INVOICING', block_reason: 'Old' };
    expect(
      planBlockUpdate(stored, { block_level: 'ALL', block_reason: 'New' }, {}),
    ).toEqual({ block_level: 'ALL', block_reason: 'New' });
    expect(planBlockUpdate(stored, invoicing, {})).toEqual({
      block_reason: 'New',
    });
  });

  it('with fill_empty_only keeps a stored block and fills only its reason', () => {
    const options = { fill_empty_only: true };
    expect(
      planBlockUpdate(
        { block_level: 'INVOICING', block_reason: 'Old' },
        { block_level: 'ALL', block_reason: 'New' },
        options,
      ),
    ).toEqual({});
    expect(
      planBlockUpdate(
        { block_level: 'INVOICING', block_reason: null },
        invoicing,
        options,
      ),
    ).toEqual({ block_reason: 'New' });
  });
});
