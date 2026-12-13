import { Prisma } from '@prisma/client';
import {
  buildUnassignedCells,
  type CapacityOrderRow,
} from './workshop-capacity.helpers.js';
import {
  buildCapacityMechanics,
  mechanicDayCapacity,
  scheduleOn,
  worksAtSiteOn,
  type CapacityMechanicInput,
  type CapacityScheduleVersion,
} from './workshop-capacity.mechanics.js';
import type { EffectiveHours } from './workshop-planner.hours.js';

const SITE = 'site-1';
const open: EffectiveHours = {
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
};
const closed: EffectiveHours = {
  isClosed: true,
  openTime: null,
  closeTime: null,
};
// Mon 2026-10-12 .. Wed 2026-10-14, Sun 2026-10-18
const days = [
  { date: '2026-10-12', hours: open },
  { date: '2026-10-13', hours: open },
  { date: '2026-10-14', hours: open },
  { date: '2026-10-18', hours: closed },
];

function workdays(
  startTime = '08:00',
  endTime = '16:30',
  breakMinutes = 30,
): CapacityScheduleVersion['days'] {
  return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
    weekday,
    is_working: weekday <= 5,
    start_time: weekday <= 5 ? startTime : null,
    end_time: weekday <= 5 ? endTime : null,
    break_minutes: weekday <= 5 ? breakMinutes : 0,
  }));
}

function schedule(
  overrides: Partial<CapacityScheduleVersion> = {},
): CapacityScheduleVersion {
  return {
    effectiveFrom: '2026-01-01',
    siteId: null,
    days: workdays(),
    ...overrides,
  };
}

function mechanic(
  overrides: Partial<CapacityMechanicInput> = {},
): CapacityMechanicInput {
  return {
    id: 'm-1',
    name: 'Lukas',
    schedules: [schedule()],
    leaves: [],
    ...overrides,
  };
}

function order(
  overrides: Partial<CapacityOrderRow> &
    Pick<CapacityOrderRow, 'orderId' | 'localDate'>,
): CapacityOrderRow {
  return {
    orderNumber: `WO-${overrides.orderId}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: 'bay-1',
    mechanicId: 'm-1',
    plate: null,
    vehicleLabel: null,
    customerName: null,
    mechanicName: null,
    taskTitles: [],
    plannedLaborHours: new Prisma.Decimal(6),
    plannedHoursSource: 'POSITIONS',
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: new Date('2026-10-12T06:00:00.000Z'),
    carriedOverFrom: null,
    ...overrides,
  };
}

describe('workshop-capacity.mechanics', () => {
  describe('scheduleOn / worksAtSiteOn', () => {
    it('picks the latest version that started on or before the date', () => {
      const versions = [
        schedule({ effectiveFrom: '2026-01-01' }),
        schedule({ effectiveFrom: '2026-10-13', siteId: 'other' }),
      ];
      expect(scheduleOn(versions, '2026-10-12')?.effectiveFrom).toBe(
        '2026-01-01',
      );
      expect(scheduleOn(versions, '2026-10-13')?.siteId).toBe('other');
      expect(scheduleOn(versions, '2025-12-31')).toBeNull();
    });

    it('counts a mechanic without schedule or with an unbound one as on site', () => {
      expect(worksAtSiteOn([], '2026-10-12', SITE)).toBe(true);
      expect(worksAtSiteOn([schedule()], '2026-10-12', SITE)).toBe(true);
      expect(
        worksAtSiteOn([schedule({ siteId: 'other' })], '2026-10-12', SITE),
      ).toBe(false);
    });
  });

  describe('mechanicDayCapacity', () => {
    it('uses the net working hours of the schedule weekday', () => {
      expect(mechanicDayCapacity(mechanic(), days[0], SITE).toNumber()).toBe(8);
    });

    it('is zero on a non-working weekday and on a closed site day', () => {
      const weekendOpen = { date: '2026-10-17', hours: open };
      expect(
        mechanicDayCapacity(mechanic(), weekendOpen, SITE).toNumber(),
      ).toBe(0);
      expect(mechanicDayCapacity(mechanic(), days[3], SITE).toNumber()).toBe(0);
    });

    it('caps the schedule at the open window', () => {
      const short = {
        date: '2026-10-12',
        hours: { ...open, closeTime: '12:00' },
      };
      expect(mechanicDayCapacity(mechanic(), short, SITE).toNumber()).toBe(4.5);
    });

    it('falls back to the open window without a schedule', () => {
      expect(
        mechanicDayCapacity(
          mechanic({ schedules: [] }),
          days[0],
          SITE,
        ).toNumber(),
      ).toBe(9.5);
    });

    it('is zero when the schedule belongs to another site', () => {
      const away = mechanic({ schedules: [schedule({ siteId: 'other' })] });
      expect(mechanicDayCapacity(away, days[0], SITE).toNumber()).toBe(0);
    });
  });

  describe('buildCapacityMechanics', () => {
    it('shows booked and free hours per mechanic and day', () => {
      const [row] = buildCapacityMechanics({
        mechanics: [mechanic()],
        days,
        orders: [order({ orderId: 'a', localDate: '2026-10-12' })],
        siteId: SITE,
      });
      expect(row.days[0]).toMatchObject({
        capacityHours: 8,
        bookedHours: 6,
        freeHours: 2,
        isOverbooked: false,
        absence: null,
      });
      expect(row.days[0].orders.map((o) => o.orderNumber)).toEqual(['WO-a']);
      expect(row.days[1]).toMatchObject({ capacityHours: 8, freeHours: 8 });
    });

    it('marks booked leave as absence with zero capacity', () => {
      const [row] = buildCapacityMechanics({
        mechanics: [
          mechanic({
            leaves: [{ startOn: '2026-10-13', endOn: '2026-10-14' }],
          }),
        ],
        days,
        orders: [],
        siteId: SITE,
      });
      expect(row.days.map((cell) => cell.absence)).toEqual([
        null,
        'LEAVE',
        'LEAVE',
        null,
      ]);
      expect(row.days[1]).toMatchObject({ capacityHours: 0, freeHours: 0 });
    });

    it('flags overbooking and keeps orders of an absent mechanic visible', () => {
      const [row] = buildCapacityMechanics({
        mechanics: [
          mechanic({
            leaves: [{ startOn: '2026-10-12', endOn: '2026-10-12' }],
          }),
        ],
        days,
        orders: [order({ orderId: 'a', localDate: '2026-10-12' })],
        siteId: SITE,
      });
      expect(row.days[0]).toMatchObject({
        absence: 'LEAVE',
        bookedHours: 6,
        isOverbooked: true,
      });
      expect(row.days[0].orders).toHaveLength(1);
    });

    it('does not mix up the orders of two mechanics', () => {
      const rows = buildCapacityMechanics({
        mechanics: [mechanic(), mechanic({ id: 'm-2', name: 'Florian' })],
        days,
        orders: [
          order({ orderId: 'a', localDate: '2026-10-12', mechanicId: 'm-2' }),
        ],
        siteId: SITE,
      });
      expect(rows[0].days[0].bookedHours).toBe(0);
      expect(rows[1].days[0].bookedHours).toBe(6);
    });
  });

  describe('buildUnassignedCells by mechanic', () => {
    it('collects orders without mechanic and never overbooks', () => {
      const cells = buildUnassignedCells({
        by: 'mechanic',
        days,
        orders: [
          order({ orderId: 'a', localDate: '2026-10-12', mechanicId: null }),
          order({ orderId: 'b', localDate: '2026-10-12' }),
        ],
      });
      expect(cells[0].orders.map((o) => o.orderNumber)).toEqual(['WO-a']);
      expect(cells[0]).toMatchObject({
        capacityHours: 0,
        bookedHours: 6,
        isOverbooked: false,
      });
      expect(cells[1].orders).toEqual([]);
    });
  });
});
