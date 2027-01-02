import { describe, expect, it } from 'vitest';
import { LeaveRequestStatus, WorkshopOrderStatus } from '@prisma/client';
import {
  plannerBayFilter,
  plannerLeaveFilter,
  plannerOrderFilter,
  plannerUnassignedOrderFilter,
  plannerUnassignedRead,
} from './workshop-planner.queries.js';

const range = {
  from: new Date('2026-08-24T00:00:00.000Z'),
  to: new Date('2026-08-26T22:00:00.000Z'),
};

describe('workshop-planner.queries', () => {
  describe('plannerBayFilter', () => {
    it('selects active bays', () => {
      expect(plannerBayFilter()).toEqual({ is_active: true });
    });

    it('AUT-2409: also loads floor orders whose planned end has passed when "now" is given', () => {
      const now = new Date('2026-12-09T07:50:00.000Z');
      expect(plannerOrderFilter(range, undefined, now).OR?.[0]).toEqual({
        scheduled_end_at: { lte: now },
        car_with_customer_since: null,
        status: {
          in: [WorkshopOrderStatus.INTAKE, WorkshopOrderStatus.IN_PROGRESS],
        },
      });
    });

    it('narrows to one bay when a bay id is given', () => {
      expect(plannerBayFilter('bay-2')).toEqual({
        is_active: true,
        id: 'bay-2',
      });
    });
  });

  describe('plannerOrderFilter', () => {
    it('selects active orders scheduled into the range or unscheduled on the floor', () => {
      expect(plannerOrderFilter(range)).toEqual({
        status: {
          in: [
            WorkshopOrderStatus.SCHEDULED,
            WorkshopOrderStatus.INTAKE,
            WorkshopOrderStatus.IN_PROGRESS,
          ],
        },
        bay_id: { not: null },
        OR: [
          {
            scheduled_start_at: { lt: range.to },
            scheduled_end_at: { gt: range.from },
          },
          {
            scheduled_start_at: null,
            scheduled_end_at: null,
            car_with_customer_since: null,
            status: {
              in: [WorkshopOrderStatus.INTAKE, WorkshopOrderStatus.IN_PROGRESS],
            },
          },
        ],
      });
    });

    it('narrows to one bay when a bay id is given', () => {
      expect(plannerOrderFilter(range, 'bay-2')).toEqual(
        expect.objectContaining({ bay_id: 'bay-2' }),
      );
    });
  });

  describe('plannerUnassignedRead (AUT-4145)', () => {
    it('keeps the capped filter for the planner', () => {
      expect(
        plannerUnassignedRead(range, { allDated: false, limit: 20 }),
      ).toEqual({ filter: plannerUnassignedOrderFilter(range), take: 20 });
    });

    it('reads every order with a slot in the range for the day list, without undated ones', () => {
      const read = plannerUnassignedRead(range, { allDated: true, limit: 20 });

      expect(read.take).toBeUndefined();
      expect(read.filter.scheduled_start_at).toEqual({ lt: range.to });
      expect(read.filter.OR).toEqual([
        { scheduled_end_at: { gt: range.from } },
        { scheduled_end_at: null, scheduled_start_at: { gte: range.from } },
      ]);
    });
  });

  describe('plannerUnassignedOrderFilter', () => {
    it('selects active orders without a bay that are slotted in range or have no slot', () => {
      expect(plannerUnassignedOrderFilter(range)).toEqual({
        status: {
          in: [
            WorkshopOrderStatus.SCHEDULED,
            WorkshopOrderStatus.INTAKE,
            WorkshopOrderStatus.IN_PROGRESS,
          ],
        },
        bay_id: null,
        OR: [
          {
            scheduled_start_at: { lt: range.to },
            scheduled_end_at: { gt: range.from },
          },
          { scheduled_start_at: null },
          { scheduled_end_at: null },
        ],
      });
    });
  });

  describe('plannerLeaveFilter', () => {
    it('selects only booked leave that overlaps the local-day bounds', () => {
      const bounds = {
        fromLocalDate: new Date('2026-08-24T00:00:00.000Z'),
        toLocalDate: new Date('2026-08-26T00:00:00.000Z'),
      };

      expect(plannerLeaveFilter(bounds)).toEqual({
        status: LeaveRequestStatus.BOOKED,
        start_on: { lte: bounds.toLocalDate },
        end_on: { gte: bounds.fromLocalDate },
      });
    });
  });
});
