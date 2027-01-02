import { describe, expect, it } from 'vitest';
import {
  classifyOutboundAssignment,
  isOutboundPickable,
} from './tyre-outbound-assignment.rules.js';

describe('classifyOutboundAssignment', () => {
  it.each([
    ['IN_STORAGE', 0, false, 'ASSIGNED'],
    ['IN_STORAGE', 1, false, 'CONFLICT'],
    ['ON_VEHICLE', 0, false, 'SET_UNAVAILABLE'],
    ['ON_VEHICLE', 2, false, 'SET_UNAVAILABLE'],
    ['ON_VEHICLE', 0, true, 'FULFILLED'],
    ['ON_VEHICLE', 2, true, 'FULFILLED'],
    ['IN_STORAGE', 0, true, 'ASSIGNED'],
  ] as const)(
    'set %s with %i competitor(s), checked out for this order %s is %s',
    (setStatus, competingOrders, checkedOutForThisOrder, state) => {
      expect(
        classifyOutboundAssignment({
          setStatus,
          competingOrders,
          checkedOutForThisOrder,
        }),
      ).toBe(state);
    },
  );
});

describe('isOutboundPickable', () => {
  const start = new Date('2026-12-14T08:00:00.000Z');

  it.each([
    ['ASSIGNED', 'SCHEDULED', start, true],
    ['ASSIGNED', 'INTAKE', start, true],
    ['ASSIGNED', 'IN_PROGRESS', start, false],
    ['ASSIGNED', 'CANCELLED', start, false],
    ['ASSIGNED', 'SCHEDULED', null, false],
    ['CONFLICT', 'SCHEDULED', start, false],
    ['SET_UNAVAILABLE', 'SCHEDULED', start, false],
    ['NONE', 'SCHEDULED', start, false],
  ] as const)(
    '%s on a %s order starting %s is pickable=%s',
    (state, orderStatus, scheduledStartAt, expected) => {
      expect(isOutboundPickable({ state, orderStatus, scheduledStartAt })).toBe(
        expected,
      );
    },
  );
});
