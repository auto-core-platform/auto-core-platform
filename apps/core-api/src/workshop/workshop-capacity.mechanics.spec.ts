import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildCapacityDays,
  buildCapacityTotals,
  buildUnassignedCells,
  type CapacityOrderRow,
} from './workshop-capacity.helpers.js';
import {
  buildCapacityMechanics,
  buildCapacityStaffing,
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
    scheduledEndAt: null,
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

    it('halves capacity for a half-day leave and records absenceDayPart', () => {
      const [row] = buildCapacityMechanics({
        mechanics: [
          mechanic({
            leaves: [
              {
                startOn: '2026-10-12',
                endOn: '2026-10-12',
                dayPart: 'MORNING',
              },
            ],
          }),
        ],
        days,
        orders: [
          order({
            orderId: 'a',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal(2),
          }),
        ],
        siteId: SITE,
      });
      expect(row.days[0]).toMatchObject({
        absence: 'LEAVE',
        absenceDayPart: 'MORNING',
        capacityHours: 4,
        bookedHours: 2,
        freeHours: 2,
        isOverbooked: false,
      });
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

  describe('buildCapacityStaffing and pooled figures', () => {
    const saturday = {
      date: '2026-10-17',
      hours: { isClosed: false, openTime: '08:00', closeTime: '12:00' },
    };
    const week = [...days.slice(0, 3), saturday];
    const trio = [
      mechanic({ id: 'a', name: 'Florian' }),
      mechanic({ id: 'b', name: 'Lukas' }),
      mechanic({ id: 'c', name: 'Grok' }),
    ];

    it('counts no hours on a day nobody works (Saturday)', () => {
      const staffing = buildCapacityStaffing({
        mechanics: trio,
        days: week,
        siteId: SITE,
      });
      const [, , , sat] = buildCapacityDays(week, [], 3, staffing);
      expect(sat).toMatchObject({
        availableHours: 0,
        freeHours: 0,
        mechanicCount: 3,
        presentMechanicCount: 0,
        absentMechanicNames: [],
      });
    });

    it('removes mechanics on leave and subtracts the break', () => {
      const away = [
        mechanic({
          id: 'a',
          name: 'Florian',
          leaves: [{ startOn: '2026-10-12', endOn: '2026-10-16' }],
        }),
        mechanic({
          id: 'b',
          name: 'Lukas',
          leaves: [{ startOn: '2026-10-13', endOn: '2026-10-14' }],
        }),
        mechanic({ id: 'c', name: 'Grok' }),
      ];
      const staffing = buildCapacityStaffing({
        mechanics: away,
        days: week,
        siteId: SITE,
      });
      const [mon, , wed] = buildCapacityDays(week, [], 3, staffing);
      expect(mon).toMatchObject({
        availableHours: 16,
        mechanicCount: 3,
        presentMechanicCount: 2,
        absentMechanicNames: ['Florian'],
      });
      expect(wed).toMatchObject({
        availableHours: 8,
        presentMechanicCount: 1,
        absentMechanicNames: ['Florian', 'Lukas'],
      });
    });

    it('rates overbooking against the present mechanics', () => {
      const staffing = buildCapacityStaffing({
        mechanics: [mechanic({ id: 'a' }), ...trio.slice(1)].map((m, i) =>
          i < 2
            ? { ...m, leaves: [{ startOn: '2026-10-12', endOn: '2026-10-12' }] }
            : m,
        ),
        days: week,
        siteId: SITE,
      });
      const [mon] = buildCapacityDays(
        week,
        [order({ orderId: 'x', localDate: '2026-10-12', bayId: 'bay-1' })],
        3,
        staffing,
      );
      // 8 h available, 6 h booked
      expect(mon.utilizationPercent).toBe(75);
      expect(mon.isOverbooked).toBe(false);
      const totals = buildCapacityTotals(week, [], 3, '2026-10-12', staffing);
      expect(totals.availableHours).toBe(8 + 24 + 24 + 0);
    });

    it('flags booked hours on an open day without any working mechanic as overbooked', () => {
      const staffing = buildCapacityStaffing({
        mechanics: trio,
        days: week,
        siteId: SITE,
      });
      const [, , , sat] = buildCapacityDays(
        week,
        [
          order({
            orderId: 'y',
            localDate: '2026-10-17',
            plannedLaborHours: new Prisma.Decimal(1.5),
          }),
        ],
        3,
        staffing,
      );
      expect(sat).toMatchObject({
        availableHours: 0,
        utilizationPercent: null,
        isOverbooked: true,
      });
      const [closedDay] = buildCapacityDays(
        [{ date: '2026-10-18', hours: closed }],
        [order({ orderId: 'z', localDate: '2026-10-18' })],
        3,
      );
      expect(closedDay.isOverbooked).toBe(false);
    });

    it('caps at the bay window and ignores inactive or other-site mechanics', () => {
      const staffing = buildCapacityStaffing({
        mechanics: [
          mechanic({ id: 'a' }),
          mechanic({ id: 'b', isActive: false }),
          mechanic({ id: 'c', schedules: [schedule({ siteId: 'other' })] }),
        ],
        days: week,
        siteId: SITE,
      });
      const [mon] = buildCapacityDays(week, [], 3, staffing);
      expect(mon).toMatchObject({ availableHours: 8, mechanicCount: 1 });
    });

    it('keeps the bay window when the site has no mechanics', () => {
      expect(
        buildCapacityStaffing({ mechanics: [], days: week, siteId: SITE }),
      ).toBeUndefined();
      const [mon] = buildCapacityDays(week, [], 3, undefined);
      expect(mon).toMatchObject({
        availableHours: 28.5,
        mechanicCount: null,
        presentMechanicCount: null,
      });
    });

    it('counts a half-day leave mechanic with half their hours (21.25 h for 3x8.5h)', () => {
      const eightHalf = schedule({
        days: [1, 2, 3].map((weekday) => ({
          weekday,
          is_working: true,
          start_time: '07:30',
          end_time: '16:30',
          break_minutes: 30,
        })),
      });
      const staffing = buildCapacityStaffing({
        mechanics: [
          mechanic({ id: 'a', name: 'Florian', schedules: [eightHalf] }),
          mechanic({ id: 'b', name: 'Petra', schedules: [eightHalf] }),
          mechanic({
            id: 'c',
            name: 'Lukas Hofer',
            schedules: [eightHalf],
            leaves: [
              {
                startOn: '2026-10-12',
                endOn: '2026-10-12',
                dayPart: 'MORNING',
              },
            ],
          }),
        ],
        days: week,
        siteId: SITE,
      });
      const [mon] = buildCapacityDays(week, [], 3, staffing);
      expect(mon).toMatchObject({
        availableHours: 21.25,
        mechanicCount: 3,
        presentMechanicCount: 3,
        absentMechanicNames: ['Lukas Hofer'],
        absentMechanics: [{ name: 'Lukas Hofer', dayPart: 'MORNING' }],
      });
    });
  });

  describe('open leave requests (AUT-3835)', () => {
    const team = ['Florian', 'Petra', 'Lukas'].map((name) =>
      mechanic({ id: name, name }),
    );
    const request = (dayPart?: 'MORNING' | 'AFTERNOON') => ({
      startOn: '2026-10-12',
      endOn: '2026-10-12',
      dayPart,
    });
    const monday = (mechanics: CapacityMechanicInput[], bays = 3) =>
      buildCapacityDays(
        days,
        [],
        bays,
        buildCapacityStaffing({ mechanics, days, siteId: SITE }),
      )[0];

    it('counts the request with its hours and keeps the hours available', () => {
      const [first, second, third] = team;
      const day = monday([
        first,
        second,
        { ...third, pendingLeaves: [request()] },
      ]);

      expect(day).toMatchObject({
        availableHours: 24,
        presentMechanicCount: 3,
        absentMechanicNames: [],
        pendingLeave: { count: 1, hours: 8 },
      });
      expect(JSON.stringify(day.pendingLeave)).not.toContain('Lukas');
    });

    it('takes half the hours for a half day and adds up to a full day', () => {
      expect(
        monday([mechanic({ pendingLeaves: [request('MORNING')] })])
          .pendingLeave,
      ).toEqual({ count: 1, hours: 4 });
      expect(
        monday([
          mechanic({
            pendingLeaves: [request('MORNING'), request('AFTERNOON')],
          }),
        ]).pendingLeave,
      ).toEqual({ count: 2, hours: 8 });
    });

    it('takes only what the bay window does not already absorb', () => {
      const pending = team.map((entry, index) =>
        index === 0 ? { ...entry, pendingLeaves: [request()] } : entry,
      );
      // One bay offers 9.5 h less break; 16 h remain after approval.
      expect(monday(pending, 1).pendingLeave).toEqual({ count: 1, hours: 0 });
    });

    it('is silent without a request that would change the day', () => {
      expect(monday(team).pendingLeave).toBeNull();
      expect(
        monday([
          mechanic({
            leaves: [request()],
            pendingLeaves: [request('MORNING')],
          }),
        ]).pendingLeave,
      ).toBeNull();
      // Sunday: closed and no working day.
      const staffing = buildCapacityStaffing({
        mechanics: [
          mechanic({
            pendingLeaves: [{ startOn: '2026-10-18', endOn: '2026-10-18' }],
          }),
        ],
        days,
        siteId: SITE,
      });
      expect(
        buildCapacityDays(days, [], 3, staffing)[3].pendingLeave,
      ).toBeNull();
    });
  });
});
