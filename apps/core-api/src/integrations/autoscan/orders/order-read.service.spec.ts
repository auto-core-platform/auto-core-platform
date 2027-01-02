import { describe, expect, it } from 'vitest';
import {
  PartsReservationKind,
  PartsReservationStatus,
  Prisma,
} from '@prisma/client';
import { lineQuantities } from './order-read.service.js';

const D = (value: number) => new Prisma.Decimal(value);

/** One reservation of 6 pieces that were all picked. */
const reservation = (
  returned: number,
  staged: number,
  consumed: number,
  status: PartsReservationStatus,
) => ({
  kind: PartsReservationKind.ON_HAND,
  status,
  quantity: D(6),
  quantity_received: D(6),
  quantity_staged: D(staged),
  quantity_consumed: D(consumed),
  quantity_returned: D(returned),
  location: null,
});

describe('lineQuantities of a workshop order line (AUT-4827)', () => {
  it.each([
    [
      '6 issued, 2 returned',
      4,
      reservation(2, 0, 4, PartsReservationStatus.FULFILLED),
      4,
    ],
    [
      'then the rest of the issue is undone',
      4,
      reservation(2, 4, 0, PartsReservationStatus.STAGED),
      4,
    ],
    [
      '6 staged, 2 returned but still needed',
      6,
      reservation(2, 4, 0, PartsReservationStatus.STAGED),
      6,
    ],
  ])('%s', (_label, quantity, row, target) => {
    const result = lineQuantities({
      quantity: D(quantity),
      parts_reservations: [row],
    });

    expect(result.target.toNumber()).toBe(target);
    expect(result.actual.toNumber()).toBe(4);
  });
});
