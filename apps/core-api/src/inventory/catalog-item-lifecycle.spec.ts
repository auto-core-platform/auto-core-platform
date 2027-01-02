import { describe, expect, it } from 'vitest';
import { deactivationMarks } from './catalog-item-lifecycle.js';

describe('deactivationMarks (AUT-3143)', () => {
  const deactivated_at = new Date();

  it.each([
    [
      'deactivated with stock anywhere',
      { deactivated_at, _count: { stocks: 1 } },
      { inactive: true, discontinued: true },
    ],
    [
      'deactivated without stock',
      { deactivated_at, _count: { stocks: 0 } },
      { inactive: true },
    ],
    ['active', { deactivated_at: null, _count: { stocks: 1 } }, {}],
  ])('WHEN the part is %s THEN it is marked accordingly', (_case, item, marks) => {
    expect(deactivationMarks(item)).toEqual(marks);
  });
});
