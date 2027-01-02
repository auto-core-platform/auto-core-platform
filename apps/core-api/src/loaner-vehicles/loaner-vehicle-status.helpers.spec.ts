import { describe, expect, it } from 'vitest';
import { LoanerVehicleStatus } from '@prisma/client';
import { resolveLoanerVehicleStatus } from './loaner-vehicle-status.helpers.js';

const { AVAILABLE, ON_LOAN, PREPARATION } = LoanerVehicleStatus;

describe('resolveLoanerVehicleStatus (AUT-2018)', () => {
  it.each([
    ['returned car with the flag', ON_LOAN, true, false, PREPARATION],
    ['returned car without the flag', ON_LOAN, false, false, AVAILABLE],
    ['car with a handed-over booking', AVAILABLE, false, true, ON_LOAN],
    ['car in preparation stays there', PREPARATION, true, false, PREPARATION],
    [
      'car in preparation without flag stays there',
      PREPARATION,
      false,
      false,
      PREPARATION,
    ],
    ['idle car stays available', AVAILABLE, true, false, AVAILABLE],
  ] as const)('%s', (_name, status, flag, handedOver, expected) => {
    expect(
      resolveLoanerVehicleStatus(
        { status, prepare_after_return: flag },
        handedOver,
      ),
    ).toBe(expected);
  });
});
