import { describe, expect, it } from '@jest/globals';
import { collectScopeIds } from './storage-scope.js';

const locations = [
  { id: 'wh-a', parent_id: null },
  { id: 'shelf-a', parent_id: 'wh-a' },
  { id: 'bin-a', parent_id: 'shelf-a' },
  { id: 'wh-b', parent_id: null },
  { id: 'bin-b', parent_id: 'wh-b' },
];

describe('collectScopeIds', () => {
  it('covers the warehouse root and everything below it only', () => {
    expect([...collectScopeIds(locations, 'wh-a')].sort()).toEqual([
      'bin-a',
      'shelf-a',
      'wh-a',
    ]);
  });

  it('covers the whole site without a warehouse root', () => {
    expect(collectScopeIds(locations, null).size).toBe(5);
  });

  it('terminates on a malformed cycle', () => {
    const cyclic = [
      { id: 'x', parent_id: 'y' },
      { id: 'y', parent_id: 'x' },
    ];
    expect([...collectScopeIds(cyclic, 'x')].sort()).toEqual(['x', 'y']);
  });
});
