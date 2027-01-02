import { describe, expect, it } from 'vitest';
import {
  buildTyreSetListOrderBy,
  sortTyreSetIdsByCustomerName,
  TYRE_SET_LIST_SORT_FIELDS,
} from './tyre-set-list.sort.js';

describe('buildTyreSetListOrderBy', () => {
  it('WHEN no sort is given THEN last changed comes first', () => {
    expect(buildTyreSetListOrderBy()).toEqual([
      { updatedAt: 'desc' },
      { id: 'desc' },
    ]);
  });

  it('WHEN sorting by plannedSwapOn asc THEN due dates ascend with nulls last', () => {
    expect(buildTyreSetListOrderBy('plannedSwapOn', 'asc')).toEqual([
      { planned_swap_on: { sort: 'asc', nulls: 'last' } },
      { id: 'asc' },
    ]);
  });

  it('WHEN sorting by binLabel THEN rack comes before bin', () => {
    expect(buildTyreSetListOrderBy('binLabel', 'desc')).toEqual([
      { location: { code: 'desc' } },
      { bin_label: { sort: 'desc', nulls: 'last' } },
      { id: 'desc' },
    ]);
  });

  it('WHEN the field is unknown THEN it falls back to updatedAt', () => {
    expect(buildTyreSetListOrderBy('tenant_id', 'asc')).toEqual([
      { updatedAt: 'asc' },
      { id: 'asc' },
    ]);
  });

  it.each(TYRE_SET_LIST_SORT_FIELDS)(
    'WHEN sorting by %s THEN it ends with id',
    (field) => {
      const order = buildTyreSetListOrderBy(field, 'asc');
      expect(order.at(-1)).toEqual({ id: 'asc' });
    },
  );
});

describe('sortTyreSetIdsByCustomerName (AUT-4177)', () => {
  const row = (
    id: string,
    type: string,
    company: string | null,
    first = '',
    last = '',
  ) => ({
    id,
    customer: {
      type,
      company_name: company,
      first_name: first,
      last_name: last,
    },
  });
  // Displayed: "Karin Berger", "Leitner Bau GmbH (Karin Leitner)", "Taxi Nord".
  const rows = [
    row('taxi', 'COMPANY', 'Taxi Nord'),
    row('leitner', 'COMPANY', 'Leitner Bau GmbH', 'Karin', 'Leitner'),
    row('berger', 'PRIVATE', null, 'Karin', 'Berger'),
  ];

  it.each([
    ['asc', ['berger', 'leitner', 'taxi']],
    ['desc', ['taxi', 'leitner', 'berger']],
  ] as const)(
    'WHEN sorting %s THEN the displayed name decides',
    (direction, ids) => {
      expect(sortTyreSetIdsByCustomerName(rows, direction)).toEqual(ids);
    },
  );
});
