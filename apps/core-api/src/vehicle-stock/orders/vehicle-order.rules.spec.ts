import { describe, expect, it } from 'vitest';
import { VehicleOrderStatus } from '@prisma/client';
import {
  fromDay,
  vehicleOrderDateFlags,
  vehicleOrderViewWhere,
} from './vehicle-order.rules.js';

const order = (
  expected: string | null,
  promised: string | null,
  status: VehicleOrderStatus = VehicleOrderStatus.ORDERED,
) => ({
  status,
  expected_date: expected ? fromDay(expected) : null,
  promised_date: promised ? fromDay(promised) : null,
});

describe('vehicle order dates (AUT-4544)', () => {
  const today = '2026-03-25';

  it('is overdue by the supplier date when the expected date was yesterday', () => {
    expect(vehicleOrderDateFlags(order('2026-03-24', null), today)).toEqual({
      overdue: ['EXPECTED'],
      at_risk: false,
    });
  });

  it('names both dates when both lie before today', () => {
    expect(
      vehicleOrderDateFlags(order('2026-03-20', '2026-03-22'), today).overdue,
    ).toEqual(['EXPECTED', 'PROMISED']);
  });

  it('is at risk, not overdue, when the supplier date is after the promise', () => {
    expect(
      vehicleOrderDateFlags(order('2026-04-20', '2026-04-01'), today),
    ).toEqual({ overdue: [], at_risk: true });
  });

  it('is not overdue on the date itself or without a date', () => {
    expect(vehicleOrderDateFlags(order(today, today), today).overdue).toEqual(
      [],
    );
    expect(vehicleOrderDateFlags(order(null, null), today).overdue).toEqual([]);
  });

  it('never marks a cancelled or received order', () => {
    for (const status of [
      VehicleOrderStatus.CANCELLED,
      VehicleOrderStatus.RECEIVED,
    ]) {
      expect(
        vehicleOrderDateFlags(order('2026-03-01', '2026-02-01', status), today),
      ).toEqual({ overdue: [], at_risk: false });
    }
  });

  it('bounds "arrives this month" by the month of today, over the year end', () => {
    expect(vehicleOrderViewWhere('arrives_this_month', '2026-12-31')).toEqual({
      status: { in: ['DRAFT', 'ORDERED', 'VIN_ASSIGNED'] },
      expected_date: { gte: fromDay('2026-12-01'), lt: fromDay('2027-01-01') },
    });
  });
});
