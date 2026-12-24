import { describe, expect, it } from '@jest/globals';
import { followUpStatusForOutcome } from './follow-up.status.js';

describe('followUpStatusForOutcome', () => {
  it.each([
    ['REACHED', 'IN_PROGRESS'],
    ['NO_ANSWER', 'IN_PROGRESS'],
    ['APPOINTMENT_BOOKED', 'DONE'],
    ['DECLINED', 'DONE'],
  ] as const)('maps %s to %s', (outcome, status) => {
    expect(followUpStatusForOutcome(outcome)).toBe(status);
  });
});
