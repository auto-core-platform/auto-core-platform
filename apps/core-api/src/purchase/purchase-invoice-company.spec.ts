import { describe, expect, it } from 'vitest';
import {
  assertLinesOfBillCompany,
  linesOfOtherCompany,
} from './purchase-invoice-company.js';

const line = (entity: string | null) => ({
  catalog_item: { name: 'Part' },
  purchase_order: {
    order_number: `PO-${entity ?? 'old'}`,
    site: entity ? { legal_entity_id: entity } : null,
  },
});

describe('purchase invoice company rule (AUT-4592)', () => {
  it('accepts own and siteless orders', () => {
    expect(() =>
      assertLinesOfBillCompany([line('a'), line(null)], 'a'),
    ).not.toThrow();
  });

  it('names every line of another company', () => {
    expect(linesOfOtherCompany([line('a'), line('b')], 'a')).toEqual([
      line('b'),
    ]);
  });

  it('reports a bill without company that mixes companies, but does not block it', () => {
    expect(() =>
      assertLinesOfBillCompany([line('a'), line('b')], null),
    ).not.toThrow();
    expect(linesOfOtherCompany([line('a'), line('a')], null)).toEqual([]);
    expect(linesOfOtherCompany([line('a'), line('b')], null)).toHaveLength(2);
  });
});
