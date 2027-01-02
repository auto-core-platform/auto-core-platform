import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  INVOICE_PREFIX_INVALID_CODE,
  normalizeInvoicePrefix,
} from './finance-invoice-prefix.helpers.js';

describe('normalizeInvoicePrefix (AUT-1652)', () => {
  it('trims and accepts prefixes with and without the year placeholder', () => {
    expect(normalizeInvoicePrefix('  RE-{YYYY}-  ')).toBe('RE-{YYYY}-');
    expect(normalizeInvoicePrefix('INV/2026.')).toBe('INV/2026.');
    expect(normalizeInvoicePrefix('{YYYY}')).toBe('{YYYY}');
  });

  it.each(['', '   ', 'x'.repeat(21), 'RE 2026', 'RE-{YY}-', 'RE-ä-'])(
    'rejects %j with INVOICE_PREFIX_INVALID',
    (prefix) => {
      try {
        normalizeInvoicePrefix(prefix);
        throw new Error('expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: INVOICE_PREFIX_INVALID_CODE,
        });
      }
    },
  );
});
