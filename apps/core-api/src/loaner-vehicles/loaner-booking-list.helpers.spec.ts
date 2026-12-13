import { BadRequestException } from '@nestjs/common';
import {
  buildLoanerBookingListWhere,
  encodeLoanerBookingCursor,
} from './loaner-booking-list.helpers.js';

describe('buildLoanerBookingListWhere', () => {
  it('always scopes to tenant and site', () => {
    expect(buildLoanerBookingListWhere('t1', 's1', {})).toEqual({
      tenant_id: 't1',
      loaner_vehicle: { site_id: 's1' },
    });
  });

  it('narrows by vehicle, statuses and period', () => {
    const where = buildLoanerBookingListWhere('t1', 's1', {
      loanerVehicleId: 'v1',
      statuses: ['RESERVED', 'HANDED_OVER'],
      from: '2026-01-01T00:00:00.000Z',
      to: '2026-02-01T00:00:00.000Z',
    });
    expect(where).toMatchObject({
      tenant_id: 't1',
      loaner_vehicle: { site_id: 's1' },
      loaner_vehicle_id: 'v1',
      status: { in: ['RESERVED', 'HANDED_OVER'] },
    });
    expect(where.AND).toEqual([
      { planned_to: { gte: new Date('2026-01-01T00:00:00.000Z') } },
      { planned_from: { lte: new Date('2026-02-01T00:00:00.000Z') } },
    ]);
  });

  it('continues after the cursor row (planned_from desc, id desc)', () => {
    const plannedFrom = new Date('2026-03-01T08:00:00.000Z');
    const cursor = encodeLoanerBookingCursor({
      planned_from: plannedFrom,
      id: 'b-5',
    });
    const where = buildLoanerBookingListWhere('t1', 's1', { cursor });
    expect(where.AND).toEqual([
      {
        OR: [
          { planned_from: { lt: plannedFrom } },
          { planned_from: plannedFrom, id: { lt: 'b-5' } },
        ],
      },
    ]);
  });

  it('rejects a malformed cursor', () => {
    expect(() =>
      buildLoanerBookingListWhere('t1', 's1', { cursor: 'not-a-cursor' }),
    ).toThrow(BadRequestException);
  });
});
