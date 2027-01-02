import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { dayAhead } from './workshop-capacity.ahead.js';
import {
  buildCapacityBays,
  buildCapacityDays,
  buildCapacityTotals,
  capDayFree,
  type CapacityDayInput,
  type CapacityOrderRow,
} from './workshop-capacity.helpers.js';
import {
  buildCapacityMechanics,
  buildCapacityStaffing,
  type CapacityMechanicInput,
} from './workshop-capacity.mechanics.js';
import type { EffectiveHours } from './workshop-planner.hours.js';
import {
  parseLocalDate,
  zonedWallClockToUtc,
} from './workshop-planner.time.js';

// The clock is injected, so these fixed dates never meet the real "today".
const ZONE = 'Europe/Vienna';
const SITE = 'site-1';
const PAST = '2026-10-12';
const TODAY = '2026-10-13';
const NEXT = '2026-10-14';
const open: EffectiveHours = {
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
};
const bay = {
  id: 'bay-1',
  name: 'Bay 1',
  kind: 'LIFT' as const,
  sortOrder: 0,
  isActive: true,
};

function at(time: string, timezone = ZONE): Date {
  const { year, month, day } = parseLocalDate(TODAY);
  const [hour, minute] = time.split(':').map(Number);
  return zonedWallClockToUtc(timezone, year, month, day, hour, minute);
}

function week(
  now: Date,
  hours: EffectiveHours = open,
  timezone = ZONE,
): CapacityDayInput[] {
  return [PAST, TODAY, NEXT].map((date) => ({
    date,
    hours,
    ahead:
      date === TODAY ? dayAhead({ timezone, date, hours, now }) : undefined,
  }));
}

function mechanic(
  overrides: Partial<CapacityMechanicInput> = {},
): CapacityMechanicInput {
  return { id: 'm-1', name: 'Lukas', schedules: [], leaves: [], ...overrides };
}

function booked(from: string, to: string, labor: number): CapacityOrderRow {
  return {
    orderId: 'o-1',
    orderNumber: 'WO-1',
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    bayId: bay.id,
    mechanicId: 'm-1',
    localDate: TODAY,
    plate: null,
    vehicleLabel: null,
    customerName: null,
    mechanicName: null,
    taskTitles: [],
    plannedLaborHours: new Prisma.Decimal(labor),
    plannedHoursSource: 'POSITIONS',
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: at(from),
    scheduledEndAt: at(to),
    carriedOverFrom: null,
    occupiedWindows: [{ start: at(from), end: at(to) }],
  };
}

function figures(
  days: CapacityDayInput[],
  orders: CapacityOrderRow[] = [],
  mechanics: CapacityMechanicInput[] = [mechanic()],
  siteBays = [bay],
) {
  const staffing = buildCapacityStaffing({ mechanics, days, siteId: SITE });
  const bays = buildCapacityBays({ bays: siteBays, days, orders });
  const pool = capDayFree(days, bays, orders, staffing);
  return {
    bay: bays[0].days,
    days: buildCapacityDays(pool, orders, siteBays.length, staffing),
    totals: buildCapacityTotals(
      pool,
      orders,
      siteBays.length,
      TODAY,
      staffing,
    ),
    mechanics: buildCapacityMechanics({
      mechanics,
      days,
      orders,
      siteId: SITE,
    }),
  };
}

describe("AUT-3837: today's free hours start now", () => {
  it.each([
    ['07:00', 9.5],
    ['12:00', 5],
    ['16:00', 1],
    ['16:30', 0.5],
    ['18:00', 0],
  ])('WHEN it is %s THEN an empty day has %s h free', (time, free) => {
    const result = figures(week(at(time)));

    expect(result.bay[1]).toMatchObject({
      capacityHours: 9.5,
      freeHours: free,
    });
    expect(result.days[1]).toMatchObject({
      availableHours: 9.5,
      bookedHours: 0,
      freeHours: free,
    });
    expect(result.mechanics[0].days[1]).toMatchObject({
      capacityHours: 9.5,
      freeHours: free,
    });
  });

  it('counts past days out of the week free sum, later days in full', () => {
    const { totals } = figures(week(at('16:00')));

    expect(totals).toMatchObject({ availableHours: 28.5, freeHours: 10.5 });
  });

  it('subtracts only the bookings that are still ahead from a bay', () => {
    const result = figures(week(at('12:00')), [booked('08:00', '10:00', 2)]);

    // 5 h are left of the day, the morning booking takes none of them.
    expect(result.bay[1]).toMatchObject({ bookedHours: 2, freeHours: 5 });
    expect(result.days[1]).toMatchObject({ bookedHours: 2, freeHours: 5 });
    expect(result.mechanics[0].days[1].freeHours).toBe(5);
    expect(result.totals.freeHours).toBe(14.5);

    const later = figures(week(at('12:00')), [booked('14:00', '16:00', 2)]);
    expect(later.bay[1].freeHours).toBe(3);
    expect(later.days[1].freeHours).toBe(3);
    expect(later.mechanics[0].days[1].freeHours).toBe(3);
    expect(later.totals.freeHours).toBe(12.5);
  });

  it('counts only the part of a booking in progress that is still ahead', () => {
    const result = figures(week(at('12:00')), [booked('11:00', '13:00', 2)]);

    // 5 h left, one of the two booked hours is still ahead.
    expect(result.bay[1].freeHours).toBe(4);
    expect(result.mechanics[0].days[1].freeHours).toBe(4);
    expect(result.days[1].freeHours).toBe(4);
  });

  it('WHEN the mechanic is booked until closing THEN neither cell nor day is free', () => {
    const result = figures(week(at('14:00')), [booked('14:00', '17:00', 3)]);

    expect(result.mechanics[0].days[1].freeHours).toBe(0);
    expect(result.days[1].freeHours).toBe(0);
    expect(result.totals.freeHours).toBe(9.5);
  });

  it.each([
    ['on a bay', bay.id],
    ['without a bay', null],
  ])(
    'WHEN mechanics are fewer than bays THEN work ahead %s takes their time',
    (_, bayId) => {
      const bays = ['bay-1', 'bay-2', 'bay-3'].map((id) => ({ ...bay, id }));
      const order = {
        ...booked('14:00', '17:00', 3),
        bayId,
        mechanicId: null,
      };

      const result = figures(week(at('14:00')), [order], [mechanic()], bays);

      expect(result.days[1].freeHours).toBe(0);
      // Only the next day: the one mechanic's 9.5 h.
      expect(result.totals.freeHours).toBe(9.5);
    },
  );

  it('counts booked work without standing time as still ahead', () => {
    const order = { ...booked('08:00', '10:00', 2), occupiedWindows: [] };
    const result = figures(week(at('12:00')), [order]);

    expect(result.mechanics[0].days[1].freeHours).toBe(3);
    expect(result.days[1].freeHours).toBe(3);
  });

  it('leaves out the passed part of the break', () => {
    const paused = { ...open, breakStart: '12:00', breakEnd: '13:00' };

    expect(figures(week(at('12:30'), paused)).bay[1].freeHours).toBe(4);
  });

  it("uses the site's time zone", () => {
    const now = new Date('2026-10-13T14:00:00.000Z'); // 16:00 Vienna, 10:00 New York

    expect(figures(week(now)).bay[1].freeHours).toBe(1);
    expect(figures(week(now, open, 'America/New_York')).bay[1].freeHours).toBe(
      7,
    );
  });

  it('stops at the end of the shift and at half a day with leave', () => {
    const workDay = {
      weekday: 2, // TODAY is a Tuesday
      is_working: true,
      start_time: '07:30',
      end_time: '12:00',
      break_minutes: 0,
    };
    const early = mechanic({
      schedules: [
        { effectiveFrom: '2026-01-01', siteId: null, days: [workDay] },
      ],
    });
    const gone = figures(week(at('13:00')), [], [early]);
    expect(gone.mechanics[0].days[1].freeHours).toBe(0);
    expect(gone.days[1].freeHours).toBe(0);

    const onLeave = (dayPart: 'MORNING' | 'AFTERNOON') =>
      mechanic({ leaves: [{ startOn: TODAY, endOn: TODAY, dayPart }] });
    const free = (dayPart: 'MORNING' | 'AFTERNOON') =>
      figures(week(at('13:00')), [], [onLeave(dayPart)]).mechanics[0].days[1]
        .freeHours;
    expect(free('AFTERNOON')).toBe(0);
    expect(free('MORNING')).toBe(4);
  });

  const apprentice = (overrides: Partial<CapacityMechanicInput> = {}) =>
    mechanic({ id: 'm-2', sharePercentOn: () => 50, ...overrides });

  it.each([
    ['07:30', 4.75],
    ['12:00', 2.5],
    ['16:00', 0.5],
  ])(
    'WHEN it is %s THEN a mechanic with a 50 % share has %s h free',
    (time, free) => {
      const result = figures(week(at(time)), [], [apprentice()]);

      expect(result.mechanics[0].days[1].freeHours).toBe(free);
      expect(result.days[1].freeHours).toBe(free);
    },
  );

  it('counts only the productive share of the time left in day and week', () => {
    const bays = [bay, { ...bay, id: 'bay-2' }];

    const result = figures(
      week(at('12:00')),
      [],
      [mechanic(), apprentice()],
      bays,
    );

    // 5 h at 100 % and 2.5 h at 50 %; the next day adds 9.5 h and 4.75 h.
    expect(result.days[1].freeHours).toBe(7.5);
    expect(result.totals.freeHours).toBe(21.75);
  });

  it.each([
    ['07:30', 2.38],
    ['09:30', 1.38],
    ['12:15', 0],
  ])(
    'WHEN it is %s THEN a 50 % share with afternoon leave has %s h free',
    (time, free) => {
      const onLeave = apprentice({
        leaves: [{ startOn: TODAY, endOn: TODAY, dayPart: 'AFTERNOON' }],
      });

      const result = figures(week(at(time)), [], [onLeave]);

      expect(result.mechanics[0].days[1].freeHours).toBe(free);
      expect(result.days[1].freeHours).toBe(free);
    },
  );

  it('WHEN the site is closed today THEN nothing is free', () => {
    const closed = { isClosed: true, openTime: null, closeTime: null };
    const result = figures(week(at('09:00'), closed));

    expect(result.bay[1].freeHours).toBe(0);
    expect(result.totals.freeHours).toBe(0);
  });
});
