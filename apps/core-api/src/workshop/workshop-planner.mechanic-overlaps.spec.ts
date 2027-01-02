import { describe, expect, it } from 'vitest';
import type { PlannerBookingDto } from './dto/workshop-planner.dto.js';
import { withMechanicOverlapWarnings } from './workshop-planner.mechanic-overlaps.js';

function booking(
  id: string,
  start: string,
  end: string,
  overrides: Partial<PlannerBookingDto> = {},
): PlannerBookingDto {
  return {
    orderId: id,
    orderNumber: `WO-${id}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: `bay-${id}`,
    mechanicId: 'mech-1',
    mechanicName: 'Lukas Hofer',
    scheduledStartAt: `2026-12-07T${start}:00.000Z`,
    scheduledEndAt: `2026-12-07T${end}:00.000Z`,
    customer: null,
    vehicle: { id: `v-${id}`, make: 'VW', model: 'Golf', year: 2020 },
    ...overrides,
  };
}

describe('withMechanicOverlapWarnings', () => {
  it('WHEN one mechanic has two overlapping bookings on different bays THEN both carry a MECHANIC_OVERLAP warning', () => {
    const result = withMechanicOverlapWarnings([
      booking('12', '12:00', '14:00'),
      booking('14', '12:00', '15:00'),
    ]);

    expect(result[0].warnings).toEqual([
      {
        type: 'MECHANIC_OVERLAP',
        orderId: '14',
        orderNumber: 'WO-14',
        mechanicName: 'Lukas Hofer',
      },
    ]);
    expect(result[1].warnings?.[0]).toMatchObject({ orderNumber: 'WO-12' });
  });

  it('WHEN bookings only touch, differ in mechanic or have no mechanic THEN no warning is set', () => {
    const result = withMechanicOverlapWarnings([
      booking('1', '08:00', '09:00'),
      booking('2', '09:00', '10:00'),
      booking('3', '08:00', '10:00', { mechanicId: 'mech-2' }),
      booking('4', '08:00', '10:00', { mechanicId: null, mechanicName: null }),
      booking('5', '08:00', '10:00', { mechanicId: null, mechanicName: null }),
    ]);

    expect(result.every((entry) => entry.warnings === undefined)).toBe(true);
  });

  it('WHEN an order is only on the floor without a slot THEN it is neither flagged nor flags others', () => {
    const result = withMechanicOverlapWarnings([
      booking('1', '08:00', '10:00'),
      booking('2', '08:00', '10:00', { occupancyKind: 'UNSCHEDULED_ON_FLOOR' }),
    ]);

    expect(result.every((entry) => entry.warnings === undefined)).toBe(true);
  });
});
