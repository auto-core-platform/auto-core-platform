import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import { toCapacityOrderRows } from './workshop-capacity.helpers.js';
import { floorOccupancy, isCarOnFloor } from './workshop-floor-occupancy.js';
import {
  buildPlannerBookings,
  type PlannerBookableOrder,
} from './workshop-planner.bookings.js';
import { findWorkshopSlots } from './workshop-planner.slots.js';

// "Today" is a Wednesday in winter time (Vienna = UTC+1), opening hours 08:00-17:00 local.
const NOW = new Date('2026-12-09T07:50:00.000Z');
const TODAY_WINDOW = {
  start: new Date('2026-12-09T07:00:00.000Z'),
  end: new Date('2026-12-09T16:00:00.000Z'),
};
const RANGE = {
  from: NOW,
  to: new Date('2026-12-10T00:00:00.000Z'),
};
const OPENINGS = [1, 2, 3, 4, 5].map((weekday) => ({
  id: `oh-${weekday}`,
  tenant_id: 't-1',
  site_id: 's-1',
  weekday,
  is_closed: false,
  open_time: '08:00',
  close_time: '17:00',
  break_start: null,
  break_end: null,
}));

function overdueOrder(
  overrides: Partial<PlannerBookableOrder> = {},
): PlannerBookableOrder {
  return {
    id: 'wo-53',
    order_number: 'WO-2026-0053',
    status: WorkshopOrderStatus.IN_PROGRESS,
    bay_id: 'bay-2',
    mechanic_id: null,
    mechanic: null,
    customer: null,
    vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2019, plate: 'W-1' },
    scheduled_start_at: new Date('2026-12-08T08:00:00.000Z'),
    scheduled_end_at: new Date('2026-12-08T10:00:00.000Z'),
    ...overrides,
  };
}

function slotsFor(orders: PlannerBookableOrder[]) {
  return findWorkshopSlots({
    timeZone: 'Europe/Vienna',
    slotMinutes: 60,
    range: RANGE,
    durationMinutes: 180,
    bays: [
      { id: 'bay-1', kind: 'LIFT', sort_order: 0 },
      { id: 'bay-2', kind: 'LIFT', sort_order: 1 },
    ],
    holidays: [],
    openingHours: OPENINGS,
    orders,
    now: NOW,
  });
}

describe('AUT-2409 floor occupancy', () => {
  describe('floorOccupancy', () => {
    it('extends an overdue running order to closing time and reports since when', () => {
      const occupancy = floorOccupancy(overdueOrder(), TODAY_WINDOW, NOW);
      expect(occupancy).toEqual({
        window: {
          start: TODAY_WINDOW.start,
          end: TODAY_WINDOW.end,
        },
        overdueSince: new Date('2026-12-08T10:00:00.000Z'),
      });
    });

    it('keeps its start when the planned end passed earlier today', () => {
      const order = overdueOrder({
        scheduled_start_at: new Date('2026-12-09T07:00:00.000Z'),
        scheduled_end_at: new Date('2026-12-09T07:30:00.000Z'),
      });
      expect(floorOccupancy(order, TODAY_WINDOW, NOW)?.window).toEqual({
        start: order.scheduled_start_at,
        end: TODAY_WINDOW.end,
      });
    });

    it('keeps the planned window of a running order whose end is still ahead', () => {
      const order = overdueOrder({
        scheduled_start_at: new Date('2026-12-09T07:00:00.000Z'),
        scheduled_end_at: new Date('2026-12-09T09:00:00.000Z'),
      });
      expect(floorOccupancy(order, TODAY_WINDOW, NOW)).toEqual({
        window: {
          start: order.scheduled_start_at,
          end: order.scheduled_end_at,
        },
        overdueSince: null,
      });
    });

    it('does not extend a not yet started appointment that is in the past', () => {
      const order = overdueOrder({ status: WorkshopOrderStatus.SCHEDULED });
      expect(floorOccupancy(order, TODAY_WINDOW, NOW)?.overdueSince).toBeNull();
    });
  });

  it('AUT-4621: a car the customer took along is not on the floor', () => {
    expect(isCarOnFloor(overdueOrder())).toBe(true);
    expect(isCarOnFloor(overdueOrder({ car_with_customer_since: NOW }))).toBe(
      false,
    );
  });

  describe('slot search', () => {
    it('does not offer the bay of an overdue running order today', () => {
      const slots = slotsFor([overdueOrder()]);
      expect(slots.length).toBeGreaterThan(0);
      expect(slots.every((slot) => slot.bayId === 'bay-1')).toBe(true);
    });

    it('offers the bay again when the order is not on the floor', () => {
      const slots = slotsFor([
        overdueOrder({ status: WorkshopOrderStatus.SCHEDULED }),
      ]);
      expect(slots.some((slot) => slot.bayId === 'bay-2')).toBe(true);
    });
  });

  describe('planner, slots and capacity agree on the same day', () => {
    it('shows the overdue order on its bay today, flagged, while the slot search skips that bay', () => {
      const order = overdueOrder();
      const [booking] = buildPlannerBookings(
        [order],
        TODAY_WINDOW,
        undefined,
        NOW,
      );
      expect(booking).toMatchObject({
        orderId: 'wo-53',
        bayId: 'bay-2',
        occupancyKind: 'OVERDUE_ON_FLOOR',
        overdueSince: '2026-12-08T10:00:00.000Z',
        plannedStartAt: order.scheduled_start_at?.toISOString(),
        scheduledEndAt: TODAY_WINDOW.end.toISOString(),
      });

      const capacityRows = toCapacityOrderRows(
        {
          id: order.id,
          order_number: order.order_number,
          status: order.status,
          bay_id: order.bay_id,
          mechanic_id: null,
          scheduled_start_at: order.scheduled_start_at,
          scheduled_end_at: order.scheduled_end_at,
          vehicle: { plate: 'W-1' },
          tasks: [],
        },
        {
          dates: ['2026-12-07', '2026-12-08', '2026-12-09'],
          today: '2026-12-09',
          timezone: 'Europe/Vienna',
          hoursFor: () => ({
            isClosed: false,
            openTime: '08:00',
            closeTime: '17:00',
          }),
        },
      );
      expect(capacityRows.map((row) => [row.bayId, row.localDate])).toEqual([
        ['bay-2', '2026-12-09'],
      ]);
      expect(slotsFor([order]).some((slot) => slot.bayId === 'bay-2')).toBe(
        false,
      );
    });

    it('keeps the planned window when today is outside the shown range', () => {
      const [booking] = buildPlannerBookings(
        [overdueOrder()],
        null,
        undefined,
        NOW,
      );
      expect(booking).toMatchObject({
        occupancyKind: 'BOOKING',
        scheduledEndAt: '2026-12-08T10:00:00.000Z',
      });
    });
  });
});
