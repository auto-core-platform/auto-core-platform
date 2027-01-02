import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  buildLoanerBookingListWhere,
  encodeLoanerBookingCursor,
} from './loaner-booking-list.helpers.js';

const NOW = new Date('2026-06-01T12:00:00.000Z');

describe('buildLoanerBookingListWhere', () => {
  it('always scopes to tenant and site', () => {
    expect(buildLoanerBookingListWhere('t1', 's1', {}, NOW)).toEqual({
      tenant_id: 't1',
      loaner_vehicle: { site_id: 's1' },
    });
  });

  it('narrows by vehicle, statuses and period', () => {
    const where = buildLoanerBookingListWhere(
      't1',
      's1',
      {
        loanerVehicleId: 'v1',
        statuses: ['RESERVED', 'HANDED_OVER'],
        from: '2026-01-01T00:00:00.000Z',
        to: '2026-02-01T00:00:00.000Z',
      },
      NOW,
    );
    expect(where).toMatchObject({
      tenant_id: 't1',
      loaner_vehicle: { site_id: 's1' },
      loaner_vehicle_id: 'v1',
      status: { in: ['RESERVED', 'HANDED_OVER'] },
    });
    const from = new Date('2026-01-01T00:00:00.000Z');
    const to = new Date('2026-02-01T00:00:00.000Z');
    expect(where.AND).toEqual([
      {
        OR: [
          {
            handed_over_at: { not: null, lte: to },
            OR: [{ returned_at: { gte: from } }, { returned_at: null }],
          },
          {
            handed_over_at: null,
            planned_to: { gte: from },
            planned_from: { lte: to },
          },
        ],
      },
    ]);
  });

  it('does not count an open loan for a time after now (AUT-3984)', () => {
    const from = new Date(NOW.getTime() + 1);
    const where = buildLoanerBookingListWhere(
      't1',
      's1',
      { from: from.toISOString() },
      NOW,
    );
    expect(where.AND).toEqual([
      {
        OR: [
          {
            handed_over_at: { not: null },
            OR: [{ returned_at: { gte: from } }],
          },
          { handed_over_at: null, planned_to: { gte: from } },
        ],
      },
    ]);
  });

  it('continues after the cursor row (planned_from desc, id desc)', () => {
    const plannedFrom = new Date('2026-03-01T08:00:00.000Z');
    const cursor = encodeLoanerBookingCursor({
      planned_from: plannedFrom,
      id: 'b-5',
    });
    const where = buildLoanerBookingListWhere('t1', 's1', { cursor }, NOW);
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
      buildLoanerBookingListWhere('t1', 's1', { cursor: 'not-a-cursor' }, NOW),
    ).toThrow(BadRequestException);
  });
});
