import { describe, expect, it } from 'vitest';
import type { LegacyDocumentType } from '@prisma/client';
import { legacyRetainUntil } from './legacy-document-retention.js';

const year = (docType: LegacyDocumentType, country: 'AT' | 'DE' | null) =>
  legacyRetainUntil('2024-02-29', docType, country).toISOString().slice(0, 10);

describe('legacyRetainUntil', () => {
  it.each([
    ['INVOICE', 'AT', '2031-12-31'],
    ['INVOICE', 'DE', '2032-12-31'],
    ['CREDIT_MEMO', 'DE', '2032-12-31'],
    ['OPEN_ITEM', 'AT', '2031-12-31'],
    ['OPEN_ITEM', 'DE', '2032-12-31'],
    ['SERVICE_ORDER', 'AT', '2031-12-31'],
    ['SERVICE_ORDER', 'DE', '2030-12-31'],
    ['QUOTE', 'DE', '2030-12-31'],
    ['INVOICE', null, '2032-12-31'],
    ['SERVICE_ORDER', null, '2031-12-31'],
  ] as const)(
    'keeps %s of a %s company until %s',
    (docType, country, until) => {
      expect(year(docType, country)).toBe(until);
    },
  );
});
