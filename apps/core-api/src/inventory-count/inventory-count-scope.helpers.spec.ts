import { describe, expect, it } from 'vitest';
import { collectSubtreeIds } from './inventory-count-scope.helpers.js';
import { formatInventoryCountNumber } from './inventory-count-number.util.js';
import { INVENTORY_COUNT_TRANSITIONS } from './inventory-count-transitions.js';

describe('collectSubtreeIds', () => {
  const locations = [
    { id: 'wh', parent_id: null },
    { id: 'aisle', parent_id: 'wh' },
    { id: 'bin-a', parent_id: 'aisle' },
    { id: 'bin-b', parent_id: 'wh' },
    { id: 'other-wh', parent_id: null },
    { id: 'other-bin', parent_id: 'other-wh' },
  ];

  it('returns the root and all descendants only', () => {
    expect([...collectSubtreeIds(locations, 'aisle')].sort()).toEqual([
      'aisle',
      'bin-a',
    ]);
    expect([...collectSubtreeIds(locations, 'wh')].sort()).toEqual([
      'aisle',
      'bin-a',
      'bin-b',
      'wh',
    ]);
  });
});

describe('inventory count numbering and transitions', () => {
  it('formats IV-YYYY-NNNN with zero padding', () => {
    expect(formatInventoryCountNumber(2027, 1)).toBe('IV-2027-0001');
    expect(formatInventoryCountNumber(2027, 12345)).toBe('IV-2027-12345');
  });

  it('has no way out of POSTED or CANCELLED', () => {
    expect(INVENTORY_COUNT_TRANSITIONS.POSTED).toEqual([]);
    expect(INVENTORY_COUNT_TRANSITIONS.CANCELLED).toEqual([]);
    expect(INVENTORY_COUNT_TRANSITIONS.COMPLETED).toContain('POSTED');
  });
});
