import { describe, expect, it } from 'vitest';
import {
  sortedOpenItemIds,
  type LegacyOpenItemSortKey,
} from './legacy-open-item-sort.js';

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

function key(
  id: string,
  overrides: Partial<LegacyOpenItemSortKey> = {},
): LegacyOpenItemSortKey {
  return {
    id,
    doc_no: id,
    due_date: null,
    instalment_due_date: null,
    customer: null,
    ...overrides,
  };
}

const named = (company_name: string) => ({
  id: company_name,
  company_name,
  first_name: '',
  last_name: '',
});

describe('sortedOpenItemIds', () => {
  const byDue = [
    key('none'),
    key('later', { due_date: day('2020-03-01') }),
    // The open instalment decides, not the document due date.
    key('rate', {
      due_date: day('2020-05-01'),
      instalment_due_date: day('2020-01-01'),
    }),
  ];

  it('orders by the deciding due date and keeps rows without one last in both directions', () => {
    expect(sortedOpenItemIds(byDue, 'dueDate', 'asc')).toEqual([
      'rate',
      'later',
      'none',
    ]);
    expect(sortedOpenItemIds(byDue, 'dueDate', 'desc')).toEqual([
      'later',
      'rate',
      'none',
    ]);
  });

  it('orders by the shown customer name with German collation and breaks ties by document number', () => {
    const rows = [
      key('b', { customer: named('Zander') }),
      key('c', { customer: named('Ötzi') }),
      key('a', { customer: named('Zander') }),
      key('d'),
    ];
    expect(sortedOpenItemIds(rows, 'customer', 'asc')).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
  });
});
