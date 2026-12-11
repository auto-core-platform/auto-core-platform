import {
  buildTyreSetListOrderBy,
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

  it.each(TYRE_SET_LIST_SORT_FIELDS)('WHEN sorting by %s THEN it ends with id', (field) => {
    const order = buildTyreSetListOrderBy(field, 'asc');
    expect(order.at(-1)).toEqual({ id: 'asc' });
  });
});
