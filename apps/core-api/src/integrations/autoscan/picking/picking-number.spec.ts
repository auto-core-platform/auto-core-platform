import { describe, expect, it } from 'vitest';
import { parsePickingListNumber, pickingListNumber } from './picking-number.js';

describe('picking list number (AUT-2441)', () => {
  it('round-trips the day and a warehouse code that contains separators', () => {
    const number = pickingListNumber('2026-12-14', 'WH:A-1');
    expect(number).toBe('DO:2026-12-14:WH:A-1');
    expect(parsePickingListNumber(number)).toEqual({
      date: '2026-12-14',
      warehouseCode: 'WH:A-1',
    });
  });

  it.each([
    '',
    'W:2026-12-14:WH',
    'DO:',
    'DO:2026-12-14',
    'DO:2026-12-14:',
    'DO:2026-13-40:WH',
    'DO:20261214:WH',
    'DO:2026-12-14-WH',
  ])('rejects the malformed number %j', (value) => {
    expect(parsePickingListNumber(value)).toBeNull();
  });
});
