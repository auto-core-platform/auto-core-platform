import { describe, expect, it } from '@jest/globals';
import { proposeReassignment } from './workshop-board-reassign.proposal.js';

const order = (orderId: string, hours: number, day = 'd1') => ({
  orderId,
  hours,
  day,
});
const candidate = (id: string, free: number | null | undefined) => ({
  id,
  freeHoursOn: () => free,
});

describe('proposeReassignment (AUT-3753)', () => {
  it('gives each order to whoever has the most free hours left', () => {
    const result = proposeReassignment(
      [order('small', 1), order('big', 4)],
      [candidate('a', 6), candidate('b', 3)],
    );

    expect(result.get('big')).toBe('a');
    expect(result.get('small')).toBe('b');
  });

  it('spreads orders without hours evenly', () => {
    const result = proposeReassignment(
      [order('one', 0), order('two', 0)],
      [candidate('a', 4), candidate('b', 4)],
    );

    expect([...result.values()].sort()).toEqual(['a', 'b']);
  });

  it('ranks unknown hours last and skips whoever cannot take the day', () => {
    const result = proposeReassignment(
      [order('one', 2)],
      [
        candidate('gone', undefined),
        candidate('unknown', null),
        candidate('full', -1),
      ],
    );

    expect(result.get('one')).toBe('full');
  });

  it('proposes nobody when no candidate is present', () => {
    expect(proposeReassignment([order('one', 2)], []).get('one')).toBeNull();
  });
});
