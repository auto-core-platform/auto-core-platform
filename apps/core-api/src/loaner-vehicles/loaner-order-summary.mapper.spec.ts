import { describe, expect, it } from 'vitest';
import { LoanerBookingStatus, LoanerVehicleStatus } from '@prisma/client';
import { mapWorkshopOrderLoanerBookingSummary } from './loaner.mapper.js';

describe('mapWorkshopOrderLoanerBookingSummary (AUT-2018)', () => {
  const booking = {
    id: 'b-1',
    status: LoanerBookingStatus.RESERVED,
    planned_from: new Date('2026-12-14T07:00:00.000Z'),
    planned_to: new Date('2026-12-15T07:00:00.000Z'),
    loaner_vehicle_id: 'lv-1',
    loaner_vehicle: {
      display_name: 'Polo Ersatz',
      status: LoanerVehicleStatus.PREPARATION,
      vehicle: { make: 'VW', model: 'Polo', plate: 'W-1' },
    },
  };

  it('names the vehicle status so the order can hide the hand-over', () => {
    const summary = mapWorkshopOrderLoanerBookingSummary([booking as never]);
    expect(summary).toMatchObject({
      loanerVehicleId: 'lv-1',
      loanerVehicleStatus: LoanerVehicleStatus.PREPARATION,
    });
  });

  it('returns nothing without a booking', () => {
    expect(mapWorkshopOrderLoanerBookingSummary([])).toBeUndefined();
  });
});
