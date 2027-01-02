import { describe, expect, it } from 'vitest';
import { assertSeriesPrefixesDistinct } from './credit-note-series.helpers.js';

const current = {
  invoice_prefix: 'RE-{YYYY}-',
  credit_note_prefix: 'GS-{YYYY}-',
};

describe('assertSeriesPrefixesDistinct (AUT-2948)', () => {
  it.each([
    [
      'both set to the same new value',
      { invoicePrefix: 'AS-', creditNotePrefix: 'AS-' },
    ],
    ['invoice set to the stored credit note', { invoicePrefix: 'GS-{YYYY}-' }],
    [
      'credit note set to the stored invoice',
      { creditNotePrefix: 'RE-{YYYY}-' },
    ],
  ])('rejects %s', (_label, next) => {
    expect(() => assertSeriesPrefixesDistinct(current, next)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'CREDIT_NOTE_PREFIX_IN_USE',
        }),
      }),
    );
  });

  it.each([
    ['nothing changes', {}],
    [
      'the two values are swapped',
      { invoicePrefix: 'GS-{YYYY}-', creditNotePrefix: 'RE-{YYYY}-' },
    ],
  ])('accepts a save where %s', (_label, next) => {
    expect(() => assertSeriesPrefixesDistinct(current, next)).not.toThrow();
  });

  it('does not block other saves of an entity that already shares a prefix', () => {
    const shared = { invoice_prefix: 'AS-', credit_note_prefix: 'AS-' };
    expect(() =>
      assertSeriesPrefixesDistinct(shared, {
        invoicePrefix: 'AS-',
        creditNotePrefix: 'AS-',
      }),
    ).not.toThrow();
  });
});
