import { describe, expect, it } from '@jest/globals';
import {
  followUpStandWhere,
  followUpStatusForOutcome,
} from './follow-up.status.js';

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

describe('followUpStandWhere', () => {
  it('filters nothing for ALL and for no filter', () => {
    expect(followUpStandWhere('ALL')).toEqual({});
    expect(followUpStandWhere(undefined)).toEqual({});
  });

  it('OPEN means no current entry', () => {
    expect(followUpStandWhere('OPEN')).toEqual({
      follow_up_entries: { none: { is_current: true } },
    });
  });

  it('ACTIVE hides only the sales whose current entry is DONE', () => {
    expect(followUpStandWhere('ACTIVE')).toEqual({
      NOT: {
        follow_up_entries: { some: { is_current: true, status: 'DONE' } },
      },
    });
  });

  it('IN_PROGRESS and DONE read the current entry only', () => {
    expect(followUpStandWhere('IN_PROGRESS')).toEqual({
      follow_up_entries: {
        some: { is_current: true, status: 'IN_PROGRESS' },
      },
    });
    expect(followUpStandWhere('DONE')).toEqual({
      follow_up_entries: { some: { is_current: true, status: 'DONE' } },
    });
  });
});
