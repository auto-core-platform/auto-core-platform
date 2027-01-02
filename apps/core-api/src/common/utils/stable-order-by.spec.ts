import { describe, expect, it } from 'vitest';
import { withIdTieBreak } from './stable-order-by.js';

describe('withIdTieBreak', () => {
  it('appends id after a single sort key', () => {
    expect(withIdTieBreak({ status: 'asc' })).toEqual([
      { status: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('appends id after the last of several sort keys without changing the input', () => {
    const orderBy = [{ sort_order: 'asc' }, { name: 'asc' }];

    expect(withIdTieBreak(orderBy)).toEqual([...orderBy, { id: 'asc' }]);
    expect(orderBy).toHaveLength(2);
  });

  it('keeps an existing id sort and its direction', () => {
    expect(withIdTieBreak({ id: 'desc' })).toEqual([{ id: 'desc' }]);
  });

  it('sorts by id alone when the list has no sort', () => {
    expect(withIdTieBreak(undefined)).toEqual([{ id: 'asc' }]);
  });
});
