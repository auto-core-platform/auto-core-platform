import { describe, expect, it } from 'vitest';
import {
  parseOrderNumber,
  salesContractNumber,
  workshopContractNumber,
} from './order-number.js';

describe('order numbers', () => {
  it('prefixes a workshop order number with W:', () => {
    expect(workshopContractNumber('WO-2026-0001')).toBe('W:WO-2026-0001');
  });

  it('prefixes a sales order number with S:', () => {
    expect(salesContractNumber('SO-2026-0001')).toBe('S:SO-2026-0001');
  });

  it.each([
    ['W:WO-1', { kind: 'workshop', number: 'WO-1' }],
    ['S:SO-1', { kind: 'sales', number: 'SO-1' }],
    ['  W: WO-1 ', { kind: 'workshop', number: 'WO-1' }],
    ['WO-1', { kind: 'plain', number: 'WO-1' }],
    ['', { kind: 'plain', number: '' }],
  ])('parses %j', (input, expected) => {
    expect(parseOrderNumber(input)).toEqual(expected);
  });
});
