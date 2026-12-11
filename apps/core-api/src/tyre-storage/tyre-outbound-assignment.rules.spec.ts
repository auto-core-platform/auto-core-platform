import {
  classifyOutboundAssignment,
  isOutboundPickable,
} from './tyre-outbound-assignment.rules.js';

describe('classifyOutboundAssignment', () => {
  it.each([
    ['IN_STORAGE', 0, 'ASSIGNED'],
    ['IN_STORAGE', 1, 'CONFLICT'],
    ['ON_VEHICLE', 0, 'SET_UNAVAILABLE'],
    ['ON_VEHICLE', 2, 'SET_UNAVAILABLE'],
  ] as const)(
    'set %s with %i competitor(s) is %s',
    (setStatus, competingOrders, state) => {
      expect(classifyOutboundAssignment({ setStatus, competingOrders })).toBe(
        state,
      );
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
