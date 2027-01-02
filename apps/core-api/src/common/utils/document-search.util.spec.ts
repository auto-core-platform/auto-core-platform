import { describe, expect, it } from 'vitest';
import {
  compactDocumentNumber,
  compactNumberPattern,
  parseSearchDate,
} from './document-search.util.js';

describe('document search rules (AUT-3331)', () => {
  it.each(['re 2026 0077', 'RE20260077', 'RE-2026-0077'])(
    'compacts %s to the same number',
    (input) => {
      expect(compactDocumentNumber(input)).toBe('re20260077');
    },
  );

  it('builds a preselection pattern only for number-like input', () => {
    expect(compactNumberPattern('RE 26')).toBe('r%e%2%6');
    expect(compactNumberPattern('202600')).toBe('2%0%2%6%0%0');
    for (const input of ['Moser', '0077', '%', '_', '20.12.2026', 're1']) {
      expect(compactNumberPattern(input)).toBeNull();
    }
  });

  it('reads German and ISO dates and rejects impossible ones', () => {
    expect(parseSearchDate('20.12.2026')?.toISOString()).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    expect(parseSearchDate('2026-12-20')?.toISOString()).toBe(
      '2026-12-20T00:00:00.000Z',
    );
    for (const input of ['31.02.2026', '20.12.', 'RE-2026-0077', '1.068,00']) {
      expect(parseSearchDate(input)).toBeNull();
    }
  });
});
