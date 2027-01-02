import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildCapacityBays,
  buildCapacityDays,
  buildOpenFromThisWeek,
  buildCapacityTotals,
  buildUnassignedCells,
  holdToCapacitySource,
  openWindowHours,
  plannedLaborHoursOnDay,
  splitRowsByMechanic,
  toCapacityOrderRows,
  type CapacityOrderRow,
  type CapacitySourceOrder,
} from './workshop-capacity.helpers.js';
import { withBayOccupancy } from './workshop-capacity.occupancy.js';
import type { EffectiveHours } from './workshop-planner.hours.js';

const weekdayHours: EffectiveHours = {
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
};
const saturdayHours: EffectiveHours = {
  isClosed: false,
  openTime: '08:00',
  closeTime: '12:00',
};
const closedHours: EffectiveHours = {
  isClosed: true,
  openTime: null,
  closeTime: null,
};

const bays = [
  {
    id: 'bay-1',
    name: 'Bay 1',
    kind: 'OTHER' as const,
    sortOrder: 1,
    isActive: true,
  },
  {
    id: 'bay-2',
    name: 'Bay 2',
    kind: 'ALIGNMENT' as const,
    sortOrder: 2,
    isActive: true,
  },
];
const monday = { date: '2026-10-12', hours: weekdayHours };
const saturday = { date: '2026-10-17', hours: saturdayHours };

function row(
  overrides: Pick<
    CapacityOrderRow,
    'orderId' | 'bayId' | 'localDate' | 'plannedLaborHours'
  > &
    Partial<CapacityOrderRow>,
): CapacityOrderRow {
  return {
    orderNumber: `WO-${overrides.orderId}`,
    status: 'SCHEDULED',
    occupancyKind: 'BOOKING',
    plate: 'W-123AB',
    vehicleLabel: null,
    customerName: null,
    mechanicName: null,
    taskTitles: [],
    mechanicId: null,
    plannedHoursSource: 'POSITIONS',
    dayIndex: 1,
    dayCount: 1,
    scheduledStartAt: new Date('2026-10-12T06:00:00.000Z'),
    scheduledEndAt: null,
    carriedOverFrom: null,
    occupiedWindows: [
      {
        start: new Date(`${overrides.localDate}T05:30:00.000Z`),
        end: new Date(
          Date.parse(`${overrides.localDate}T05:30:00.000Z`) +
            overrides.plannedLaborHours.toNumber() * 3_600_000,
        ),
      },
    ],
    ...overrides,
  };
}

describe('workshop-capacity.helpers', () => {
  describe('openWindowHours', () => {
    it('returns the length of the open window in hours', () => {
      expect(openWindowHours(weekdayHours).toNumber()).toBe(9.5);
      expect(openWindowHours(saturdayHours).toNumber()).toBe(4);
    });

    it('subtracts the break from the open window', () => {
      expect(
        openWindowHours({
          ...weekdayHours,
          breakStart: '12:00',
          breakEnd: '12:30',
        }).toNumber(),
      ).toBe(9);
    });

    it('returns zero for closed days', () => {
      expect(openWindowHours(closedHours).toNumber()).toBe(0);
    });

    it('uses shortened holiday hours', () => {
      expect(
        openWindowHours({
          isClosed: false,
          openTime: '09:00',
          closeTime: '12:30',
          holidayName: 'Short day',
        }).toNumber(),
      ).toBe(3.5);
    });
  });

  describe('buildCapacityDays', () => {
    it('reports open hours and the holiday name for each date', () => {
      expect(
        buildCapacityDays(
          [
            monday,
            {
              date: '2026-10-26',
              hours: {
                isClosed: true,
                openTime: null,
                closeTime: null,
                holidayName: 'Nationalfeiertag',
              },
            },
          ],
          [],
          3,
        ),
      ).toEqual([
        {
          date: '2026-10-12',
          isClosed: false,
          openTime: '07:30',
          closeTime: '17:00',
          capacityHours: 9.5,
          bookedHours: 0,
          availableHours: 28.5,
          freeHours: 28.5,
          utilizationPercent: 0,
          holidayName: null,
          isOverbooked: false,
          mechanicCount: null,
          pendingLeave: null,
          presentMechanicCount: null,
          absentMechanicNames: [],
          absentMechanics: [],
        },
        {
          date: '2026-10-26',
          isClosed: true,
          openTime: null,
          closeTime: null,
          capacityHours: 0,
          bookedHours: 0,
          availableHours: 0,
          freeHours: 0,
          utilizationPercent: null,
          holidayName: 'Nationalfeiertag',
          isOverbooked: false,
          mechanicCount: null,
          pendingLeave: null,
          presentMechanicCount: null,
          absentMechanicNames: [],
          absentMechanics: [],
        },
      ]);
    });
  });

  describe('site totals (AUT-1905)', () => {
    const booked = (hours: string, bayId: string | null = 'bay-1') =>
      row({
        orderId: `o-${hours}`,
        bayId,
        localDate: '2026-10-12',
        plannedLaborHours: new Prisma.Decimal(hours),
      });

    it('pools booked, available, free and percent per day across bays', () => {
      const [day] = buildCapacityDays(
        [monday],
        [booked('12'), booked('3', null)],
        3,
      );
      expect(day).toMatchObject({
        bookedHours: 15,
        availableHours: 28.5,
        freeHours: 13.5,
        utilizationPercent: 52.6,
      });
    });

    it('keeps free at 0 and percent above 100 when overbooked', () => {
      const [day] = buildCapacityDays([monday], [booked('20')], 1);
      expect(day).toMatchObject({ freeHours: 0, utilizationPercent: 210.5 });
    });

    it('reports null percent on a closed day or without active bays', () => {
      const closed = { date: '2026-10-12', hours: closedHours };
      expect(
        buildCapacityDays([closed], [], 3)[0].utilizationPercent,
      ).toBeNull();
      expect(
        buildCapacityDays([monday], [], 0)[0].utilizationPercent,
      ).toBeNull();
    });

    it('sums the week from unrounded figures ', () => {
      const days = [monday, saturday];
      const orders = [booked('12'), booked('1', null)];
      const totals = buildCapacityTotals(days, orders, 3, '2026-10-12');
      expect(totals).toEqual({
        availableHours: 40.5,
        bookedHours: 13,
        freeHours: 27.5,
        utilizationPercent: 32.1,
      });
    });

    it('counts free hours only from today on while booked and percent cover the week', () => {
      const days = [monday, saturday];
      const orders = [booked('12'), booked('1', null)];
      const totals = buildCapacityTotals(days, orders, 3, '2026-10-17');
      expect(totals).toEqual({
        availableHours: 40.5,
        bookedHours: 13,
        freeHours: 12,
        utilizationPercent: 32.1,
      });
    });

    it('returns an empty week as zero hours and null percent', () => {
      expect(buildCapacityTotals([], [], 3, '2026-10-12')).toEqual({
        availableHours: 0,
        bookedHours: 0,
        freeHours: 0,
        utilizationPercent: null,
      });
    });
  });

  describe('buildCapacityBays', () => {
    it('AUT-2136: gives a deactivated bay no capacity, never overbooked, but keeps its orders', () => {
      const [inactive] = buildCapacityBays({
        bays: [{ ...bays[0], isActive: false }],
        days: [monday],
        orders: [
          row({
            orderId: 'o-1',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('5'),
          }),
        ],
      });

      expect(inactive.isActive).toBe(false);
      expect(inactive.days[0].orders[0]).not.toHaveProperty(
        'customerNotInformed',
      );
      expect(inactive.days[0]).toMatchObject({
        capacityHours: 0,
        bookedHours: 5,
        freeHours: 0,
        isOverbooked: false,
      });
      expect(inactive.days[0].orders.map((order) => order.orderId)).toEqual([
        'o-1',
      ]);
    });

    it('AUT-3844: sends the not-informed mark with the chip of the order', () => {
      const [bay] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'o-1',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('2'),
            customerNotInformed: true,
          }),
        ],
      });

      expect(bay.days[0].orders[0].customerNotInformed).toBe(true);
    });

    it('AUT-2153: carries the bay kind to the capacity rows', () => {
      const rows = buildCapacityBays({ bays, days: [monday], orders: [] });

      expect(rows.map((bay) => bay.kind)).toEqual(['OTHER', 'ALIGNMENT']);
    });

    it('sums planned labor hours per bay and day and reports free hours', () => {
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday, saturday],
        orders: [
          row({
            orderId: 'o-1',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('2.5'),
          }),
          row({
            orderId: 'o-2',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('4'),
            scheduledStartAt: new Date('2026-10-12T09:00:00.000Z'),
            scheduledEndAt: null,
            occupiedWindows: [
              {
                start: new Date('2026-10-12T09:00:00.000Z'),
                end: new Date('2026-10-12T13:00:00.000Z'),
              },
            ],
          }),
        ],
      });

      expect(bay1.days[0]).toMatchObject({
        date: '2026-10-12',
        capacityHours: 9.5,
        bookedHours: 6.5,
        freeHours: 3,
        isOverbooked: false,
      });
      expect(bay1.days[0].orders.map((order) => order.orderId)).toEqual([
        'o-1',
        'o-2',
      ]);
    });

    it('flags a cell as overbooked when planned hours exceed the open window', () => {
      const [, bay2] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'o-3',
            bayId: 'bay-2',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('10'),
          }),
        ],
      });

      expect(bay2.days[0]).toMatchObject({
        bookedHours: 10,
        freeHours: 0,
        isOverbooked: true,
      });
    });

    it('treats a fully booked day as not overbooked', () => {
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'o-4',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('9.5'),
          }),
        ],
      });

      expect(bay1.days[0]).toMatchObject({
        bookedHours: 9.5,
        freeHours: 0,
        isOverbooked: false,
      });
    });

    it('gives closed days zero capacity and flags any work booked on them', () => {
      const sunday = { date: '2026-10-18', hours: closedHours };
      const [empty, withWork] = buildCapacityBays({
        bays,
        days: [sunday],
        orders: [
          row({
            orderId: 'o-5',
            bayId: 'bay-2',
            localDate: '2026-10-18',
            occupancyKind: 'UNSCHEDULED_ON_FLOOR',
            scheduledStartAt: null,
            scheduledEndAt: null,
            plannedLaborHours: new Prisma.Decimal('1'),
          }),
        ],
      });

      expect(empty.days[0]).toMatchObject({
        capacityHours: 0,
        bookedHours: 0,
        freeHours: 0,
        isOverbooked: false,
      });
      expect(withWork.days[0]).toMatchObject({
        capacityHours: 0,
        bookedHours: 1,
        isOverbooked: true,
      });
    });

    it('rounds hours to two decimals', () => {
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'o-6',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('1.125'),
          }),
        ],
      });

      expect(bay1.days[0]).toMatchObject({
        bookedHours: 1.13,
        freeHours: 8.38,
      });
    });

    it('lists unscheduled work first, then by planned start', () => {
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'late',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('1'),
            scheduledStartAt: new Date('2026-10-12T09:00:00.000Z'),
            scheduledEndAt: null,
          }),
          row({
            orderId: 'early',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('1'),
            scheduledStartAt: new Date('2026-10-12T06:00:00.000Z'),
            scheduledEndAt: null,
          }),
          row({
            orderId: 'on-floor',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            occupancyKind: 'UNSCHEDULED_ON_FLOOR',
            scheduledStartAt: null,
            scheduledEndAt: null,
            plannedLaborHours: new Prisma.Decimal('1'),
          }),
        ],
      });

      expect(bay1.days[0].orders.map((order) => order.orderId)).toEqual([
        'on-floor',
        'early',
        'late',
      ]);
    });

    it('ignores orders for unknown bays and dates outside the week', () => {
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [
          row({
            orderId: 'o-7',
            bayId: 'bay-9',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('2'),
          }),
          row({
            orderId: 'o-8',
            bayId: 'bay-1',
            localDate: '2026-10-11',
            plannedLaborHours: new Prisma.Decimal('2'),
          }),
        ],
      });

      expect(bay1.days[0]).toMatchObject({ bookedHours: 0, freeHours: 9.5 });
      expect(bay1.days[0].orders).toEqual([]);
    });
  });

  describe('orders without a bay', () => {
    const unassigned = row({
      orderId: 'u1',
      bayId: null,
      localDate: '2026-10-12',
      plannedLaborHours: new Prisma.Decimal('0.4'),
    });

    it('builds one unassigned cell per day that never overbooks', () => {
      const cells = buildUnassignedCells({
        days: [monday, saturday],
        orders: [unassigned],
      });

      expect(cells).toHaveLength(2);
      expect(cells[0]).toMatchObject({
        date: '2026-10-12',
        capacityHours: 0,
        bookedHours: 0.4,
        freeHours: 0,
        isOverbooked: false,
      });
      expect(cells[0].orders.map((o) => o.orderNumber)).toEqual(['WO-u1']);
      expect(cells[1].orders).toEqual([]);
    });

    it('counts them in the day total but not in any bay cell', () => {
      const days = buildCapacityDays([monday], [unassigned], 2);
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [unassigned],
      });

      expect(days[0].bookedHours).toBe(0.4);
      expect(bay1.days[0].bookedHours).toBe(0);
    });
  });

  describe('toCapacityOrderRows', () => {
    const dates = [
      '2026-10-12',
      '2026-10-13',
      '2026-10-14',
      '2026-10-15',
      '2026-10-16',
      '2026-10-17',
      '2026-10-18',
    ];
    const week = {
      timezone: 'Europe/Vienna',
      today: '2026-10-14',
      dates,
      hoursFor: (date: string): EffectiveHours =>
        date.endsWith('-17') ? saturdayHours : weekdayHours,
    };

    function source(
      overrides: Partial<CapacitySourceOrder> = {},
    ): CapacitySourceOrder {
      return {
        id: 'o-src',
        order_number: 'WO-SRC',
        status: 'SCHEDULED',
        bay_id: 'bay-1',
        mechanic_id: null,
        scheduled_start_at: new Date('2026-10-12T06:00:00.000Z'),
        scheduled_end_at: null,
        vehicle: { plate: 'W-SRC' },
        tasks: [
          { line_items: [{ quantity: new Prisma.Decimal('2.5') }] },
          { line_items: [{ quantity: new Prisma.Decimal('1.5') }] },
        ],
        ...overrides,
      };
    }

    const hoursOf = (rows: CapacityOrderRow[]) =>
      rows.map((r) => [r.localDate, r.plannedLaborHours.toNumber()]);

    it('AUT-3844: marks a moved appointment the customer has not been told about', () => {
      const marker = new Date('2026-10-09T06:00:00.000Z');
      const [pending] = toCapacityOrderRows(
        source({ reschedule_notice_from_start_at: marker }),
        week,
      );
      const [informed] = toCapacityOrderRows(source(), week);
      const [onFloor] = toCapacityOrderRows(
        source({
          status: 'INTAKE',
          reschedule_notice_from_start_at: marker,
        }),
        week,
      );
      expect(pending.customerNotInformed).toBe(true);
      expect(informed).not.toHaveProperty('customerNotInformed');
      expect(onFloor).not.toHaveProperty('customerNotInformed');
    });

    it('AUT-1911: carries customer, mechanic, vehicle and task titles to the row', () => {
      const [first] = toCapacityOrderRows(
        source({
          customer: {
            first_name: 'Johanna',
            last_name: 'Huber',
            company_name: null,
          },
          mechanic: { name: 'Lukas Hofer' },
          vehicle: { plate: 'W-SRC', make: 'VW', model: 'Golf' },
          tasks: [
            { title: 'Kupplung', line_items: [] },
            { title: 'Ölwechsel', line_items: [] },
          ],
        }),
        week,
      );
      expect(first).toMatchObject({
        customerName: 'Johanna Huber',
        mechanicName: 'Lukas Hofer',
        vehicleLabel: 'VW Golf',
        taskTitles: ['Kupplung', 'Ölwechsel'],
      });
    });

    it('AUT-1911: prefers the company name and leaves a missing customer, mechanic and vehicle empty', () => {
      const [company] = toCapacityOrderRows(
        source({
          customer: {
            first_name: 'Jo',
            last_name: 'Huber',
            company_name: ' Huber GmbH ',
          },
        }),
        week,
      );
      const [bare] = toCapacityOrderRows(source({ customer: null }), week);
      expect(company.customerName).toBe('Huber GmbH');
      expect(bare).toMatchObject({
        customerName: null,
        mechanicName: null,
        vehicleLabel: null,
        taskTitles: [],
      });
    });

    it('AUT-1901: counts the appointment window when the order has no LABOR positions', () => {
      const rows = toCapacityOrderRows(
        source({
          tasks: [],
          scheduled_end_at: new Date('2026-10-12T08:00:00.000Z'),
        }),
        week,
      );
      expect(hoursOf(rows)).toEqual([['2026-10-14', 2]]);
      expect(rows[0].plannedHoursSource).toBe('APPOINTMENT');
    });

    it.each([
      {
        name: 'overnight appointment',
        start: '2026-10-14T13:00:00.000Z',
        end: '2026-10-15T08:00:00.000Z',
        closedThursday: false,
        expected: [
          ['2026-10-14', 2],
          ['2026-10-15', 2.5],
        ],
      },
      {
        name: 'appointment spanning a closed day',
        start: '2026-10-14T13:00:00.000Z',
        end: '2026-10-16T08:00:00.000Z',
        closedThursday: true,
        expected: [
          ['2026-10-14', 2],
          ['2026-10-16', 2.5],
        ],
      },
      {
        name: 'single-day appointment clipped to opening hours',
        start: '2026-10-14T03:00:00.000Z',
        end: '2026-10-14T18:00:00.000Z',
        closedThursday: false,
        expected: [['2026-10-14', 9.5]],
      },
    ])(
      'AUT-1901: counts only the open part of the window per day: $name',
      ({ start, end, closedThursday, expected }) => {
        const rows = toCapacityOrderRows(
          source({
            tasks: [],
            scheduled_start_at: new Date(start),
            scheduled_end_at: new Date(end),
          }),
          {
            ...week,
            hoursFor: (date: string) =>
              closedThursday && date === '2026-10-15'
                ? closedHours
                : week.hoursFor(date),
          },
        );
        expect(hoursOf(rows)).toEqual(expected);
        expect(rows.every((r) => r.plannedHoursSource === 'APPOINTMENT')).toBe(
          true,
        );
      },
    );

    it('AUT-1901: keeps the positions sum when positions exist, even with an appointment window', () => {
      const rows = toCapacityOrderRows(
        source({ scheduled_end_at: new Date('2026-10-12T08:00:00.000Z') }),
        week,
      );
      expect(hoursOf(rows)).toEqual([['2026-10-14', 4]]);
      expect(rows[0].plannedHoursSource).toBe('POSITIONS');
    });

    it('AUT-1901: counts 0 h from positions when there is neither a position nor an end', () => {
      const rows = toCapacityOrderRows(source({ tasks: [] }), week);
      expect(hoursOf(rows)).toEqual([['2026-10-14', 0]]);
      expect(rows[0].plannedHoursSource).toBe('POSITIONS');
    });

    it('keeps a Sunday order in the week and counts every order of the week once', () => {
      const sunday = toCapacityOrderRows(
        source({
          id: 'o-sun',
          scheduled_start_at: new Date('2026-10-18T08:00:00.000Z'),
        }),
        week,
      );
      const monday = toCapacityOrderRows(source({ id: 'o-mon' }), week);
      const rows = [...sunday, ...monday];

      expect(sunday[0]).toMatchObject({
        orderId: 'o-sun',
        localDate: '2026-10-18',
      });
      expect(rows).toHaveLength(2);

      const closedSunday = {
        date: '2026-10-18',
        hours: {
          isClosed: true,
          openTime: null,
          closeTime: null,
          holidayName: null,
        },
      } as unknown as Parameters<typeof buildCapacityBays>[0]['days'][number];
      const [bay1] = buildCapacityBays({
        bays: [
          {
            id: 'bay-1',
            name: 'Bay 1',
            kind: 'OTHER' as const,
            sortOrder: 1,
            isActive: true,
          },
        ],
        days: [closedSunday],
        orders: rows,
      });
      expect(bay1.days[0].orders.map((order) => order.orderId)).toEqual([
        'o-sun',
      ]);
      expect(bay1.days[0]).toMatchObject({
        capacityHours: 0,
        isOverbooked: true,
      });
    });

    it('counts a timed order on its local day in the site timezone and sums every task', () => {
      // 22:30Z on Monday is 00:30 on Tuesday in Vienna (CEST).
      const rows = toCapacityOrderRows(
        source({ scheduled_start_at: new Date('2026-10-12T22:30:00.000Z') }),
        { ...week, today: '2026-10-12' },
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        orderId: 'o-src',
        orderNumber: 'WO-SRC',
        bayId: 'bay-1',
        localDate: '2026-10-13',
        plate: 'W-SRC',
        occupancyKind: 'BOOKING',
        dayIndex: 1,
        dayCount: 1,
        carriedOverFrom: null,
      });
      expect(rows[0].plannedLaborHours.toNumber()).toBe(4);
    });

    it('counts unscheduled work already on the floor against today', () => {
      const rows = toCapacityOrderRows(
        source({ scheduled_start_at: null, status: 'IN_PROGRESS' }),
        week,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        localDate: '2026-10-14',
        occupancyKind: 'UNSCHEDULED_ON_FLOOR',
        scheduledStartAt: null,
        scheduledEndAt: null,
        status: 'IN_PROGRESS',
      });
    });

    it.each([
      {
        name: 'scheduled order lands on its appointment day',
        overrides: { scheduled_start_at: new Date('2026-10-15T06:00:00.000Z') },
        localDate: '2026-10-15',
        occupancyKind: 'BOOKING',
      },
      {
        name: 'unscheduled order on the floor counts today',
        overrides: { scheduled_start_at: null, status: 'INTAKE' },
        localDate: '2026-10-14',
        occupancyKind: 'UNSCHEDULED_ON_FLOOR',
      },
    ])(
      'keeps an order without a bay: $name',
      ({ overrides, localDate, occupancyKind }) => {
        const [row] = toCapacityOrderRows(
          source({ bay_id: null, ...overrides }),
          week,
        );

        expect(row).toMatchObject({ bayId: null, localDate, occupancyKind });
      },
    );

    it('shows an unscheduled order without a bay in the cell of today', () => {
      const rows = toCapacityOrderRows(
        source({
          bay_id: null,
          scheduled_start_at: null,
          status: 'INTAKE',
          tasks: [{ line_items: [{ quantity: new Prisma.Decimal('0.4') }] }],
        }),
        week,
      );
      const cells = buildUnassignedCells({
        days: week.dates.map((date) => ({ date, hours: weekdayHours })),
        orders: rows,
      });

      expect(rows).toHaveLength(1);
      expect(cells.filter((cell) => cell.orders.length > 0)).toEqual([
        expect.objectContaining({ date: '2026-10-14', bookedHours: 0.4 }),
      ]);
    });

    it('carries an in-progress order from before the week over to today and keeps its hours', () => {
      const [row] = toCapacityOrderRows(
        source({
          status: 'IN_PROGRESS',
          scheduled_start_at: new Date('2026-10-05T06:00:00.000Z'),
        }),
        week,
      );

      expect(row).toMatchObject({
        localDate: '2026-10-14',
        carriedOverFrom: '2026-10-05',
        occupancyKind: 'BOOKING',
        status: 'IN_PROGRESS',
      });
      expect(row?.plannedLaborHours.toNumber()).toBe(4);
    });

    it('carries an overdue scheduled order from yesterday over to today', () => {
      const [row] = toCapacityOrderRows(
        source({ scheduled_start_at: new Date('2026-10-13T06:00:00.000Z') }),
        week,
      );

      expect(row).toMatchObject({
        status: 'SCHEDULED',
        localDate: '2026-10-14',
        carriedOverFrom: '2026-10-13',
      });
    });

    it('keeps past orders on their own day when the shown week does not contain today', () => {
      const [row] = toCapacityOrderRows(source(), {
        ...week,
        today: '2026-10-21',
      });

      expect(row).toMatchObject({
        localDate: '2026-10-12',
        carriedOverFrom: null,
      });
    });

    it('leaves orders planned for today or later where they are', () => {
      expect(
        toCapacityOrderRows(
          source({ scheduled_start_at: new Date('2026-10-14T06:00:00.000Z') }),
          week,
        )[0],
      ).toMatchObject({ localDate: '2026-10-14', carriedOverFrom: null });
      expect(
        toCapacityOrderRows(
          source({ scheduled_start_at: new Date('2026-10-16T06:00:00.000Z') }),
          week,
        )[0],
      ).toMatchObject({ localDate: '2026-10-16', carriedOverFrom: null });
    });

    it('counts a carried-over order as standing on its bay today', () => {
      const order = source({
        status: 'IN_PROGRESS',
        scheduled_start_at: new Date('2026-10-05T06:00:00.000Z'),
      });
      const [carried] = withBayOccupancy(
        toCapacityOrderRows(order, week),
        order,
        week,
        new Date('2026-10-14T10:00:00.000Z'),
      );
      const [bay] = buildCapacityBays({
        bays: [bays[0]],
        days: [{ date: '2026-10-14', hours: weekdayHours }],
        orders: carried ? [carried] : [],
      });

      expect(bay.days[0]).toMatchObject({
        bookedHours: 9.5,
        freeHours: 0,
        isOverbooked: false,
      });
      expect(bay.days[0].orders[0]).toMatchObject({
        orderNumber: 'WO-SRC',
        carriedOverFrom: '2026-10-05',
      });
    });

    it('drops orders outside the week', () => {
      expect(
        toCapacityOrderRows(
          source({ scheduled_start_at: new Date('2026-10-19T06:00:00.000Z') }),
          week,
        ),
      ).toEqual([]);
    });

    it('spreads a multi-day order over every open day with day markers', () => {
      const rows = toCapacityOrderRows(
        source({
          tasks: [{ line_items: [{ quantity: new Prisma.Decimal(14) }] }],
          scheduled_start_at: new Date('2026-10-12T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-10-14T10:00:00.000Z'),
        }),
        week,
      );

      expect(rows.map((r) => r.localDate)).toEqual([
        '2026-10-12',
        '2026-10-13',
        '2026-10-14',
      ]);
      expect(rows.map((r) => [r.dayIndex, r.dayCount])).toEqual([
        [1, 3],
        [2, 3],
        [3, 3],
      ]);
      const total = rows.reduce(
        (sum, r) => sum.plus(r.plannedLaborHours),
        new Prisma.Decimal(0),
      );
      expect(total.toNumber()).toBeCloseTo(14, 6);
      expect(rows[1].plannedLaborHours.toNumber()).toBeCloseTo(14 / 3, 6);
    });

    it('skips closed days and holidays and weights by opening window', () => {
      const rows = toCapacityOrderRows(
        source({
          tasks: [{ line_items: [{ quantity: new Prisma.Decimal(10) }] }],
          scheduled_start_at: new Date('2026-10-15T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-10-19T10:00:00.000Z'),
        }),
        {
          ...week,
          hoursFor: (date) =>
            date === '2026-10-16' || date === '2026-10-18'
              ? closedHours
              : date === '2026-10-17'
                ? saturdayHours
                : weekdayHours,
        },
      );

      // Thu (9.5 h), Sat (4 h), Mon outside the week; Fri/Sun closed.
      expect(rows.map((r) => r.localDate)).toEqual([
        '2026-10-15',
        '2026-10-17',
      ]);
      expect(rows.map((r) => [r.dayIndex, r.dayCount])).toEqual([
        [1, 3],
        [2, 3],
      ]);
      expect(hoursOf(rows)[0][1]).toBeCloseTo((10 * 9.5) / 23, 6);
      expect(hoursOf(rows)[1][1]).toBeCloseTo((10 * 4) / 23, 6);
    });

    it('keeps the in-week days of an order that started before the week', () => {
      const rows = toCapacityOrderRows(
        source({
          tasks: [{ line_items: [{ quantity: new Prisma.Decimal(9) }] }],
          scheduled_start_at: new Date('2026-10-09T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-10-14T10:00:00.000Z'),
        }),
        week,
      );

      // Fri 9th to Wed 14th are six open days in this fixture; Monday is the 4th.
      expect(rows.map((r) => r.localDate)).toEqual([
        '2026-10-12',
        '2026-10-13',
        '2026-10-14',
      ]);
      expect(rows[0].dayIndex).toBe(4);
      expect(rows[0].dayCount).toBe(6);
      expect(rows[0].carriedOverFrom).toBeNull();
    });

    it('does not occupy the next day when the order ends exactly at local midnight', () => {
      const rows = toCapacityOrderRows(
        source({
          scheduled_start_at: new Date('2026-10-12T08:00:00.000Z'),
          // 00:00 Vienna (CEST) on the 14th.
          scheduled_end_at: new Date('2026-10-13T22:00:00.000Z'),
        }),
        { ...week, today: '2026-10-12' },
      );

      expect(rows.map((r) => r.localDate)).toEqual([
        '2026-10-12',
        '2026-10-13',
      ]);
    });

    it('carries an overdue multi-day order over to today as one block', () => {
      const rows = toCapacityOrderRows(
        source({
          scheduled_start_at: new Date('2026-10-09T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-10-12T10:00:00.000Z'),
        }),
        week,
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        localDate: '2026-10-14',
        carriedOverFrom: '2026-10-09',
        dayIndex: 1,
        dayCount: 1,
      });
      expect(rows[0].plannedLaborHours.toNumber()).toBe(4);
    });

    it('books everything on the start day when every day is closed', () => {
      const rows = toCapacityOrderRows(
        source({
          scheduled_end_at: new Date('2026-10-14T10:00:00.000Z'),
        }),
        { ...week, hoursFor: () => closedHours },
      );

      expect(hoursOf(rows)).toEqual([['2026-10-12', 4]]);
      expect(rows[0].dayCount).toBe(1);
    });

    it('AUT-2515: an online hold counts as booked hours on its bay and is not carried over', () => {
      const hold = holdToCapacitySource({
        id: 'req-1',
        bayId: 'bay-1',
        start: new Date('2026-10-12T06:00:00.000Z'),
        end: new Date('2026-10-12T08:00:00.000Z'),
        customerName: 'Hold Kunde',
      });
      const rows = toCapacityOrderRows(hold, week);

      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        occupancyKind: 'ONLINE_HOLD',
        bayId: 'bay-1',
        localDate: '2026-10-12',
        plannedHoursSource: 'APPOINTMENT',
        carriedOverFrom: null,
        customerName: 'Hold Kunde',
      });
      expect(rows[0].plannedLaborHours.toNumber()).toBe(2);
      const [cell] = buildCapacityBays({
        bays: [bays[0]],
        days: [monday],
        orders: withBayOccupancy(
          rows,
          hold,
          week,
          new Date('2026-10-14T10:00:00.000Z'),
        ),
      })[0].days;
      expect(cell.bookedHours).toBe(2);
      expect(cell.orders[0].occupancyKind).toBe('ONLINE_HOLD');
      const noMechanic = buildUnassignedCells({
        days: [monday],
        orders: rows,
        by: 'mechanic',
      });
      expect(noMechanic[0].orders).toEqual([]);
    });
  });
});

describe('buildOpenFromThisWeek (AUT-3826)', () => {
  const nextWeek = [
    '2026-10-19',
    '2026-10-20',
    '2026-10-21',
    '2026-10-22',
    '2026-10-23',
    '2026-10-24',
    '2026-10-25',
  ];
  const window = (today: string, closed: string[] = []) => ({
    timezone: 'Europe/Vienna',
    today,
    dates: nextWeek,
    hoursFor: (date: string) =>
      closed.includes(date) ? closedHours : weekdayHours,
  });
  const source = (
    number: string,
    status: string,
    start: string | null,
    end: string | null = null,
  ): CapacitySourceOrder => ({
    id: number,
    order_number: number,
    status,
    bay_id: 'bay-1',
    mechanic_id: null,
    scheduled_start_at: start ? new Date(start) : null,
    scheduled_end_at: end ? new Date(end) : null,
    vehicle: { plate: 'W-1' },
    tasks: [{ line_items: [{ quantity: new Prisma.Decimal('1.5') }] }],
  });
  const numbers = (result: ReturnType<typeof buildOpenFromThisWeek>) =>
    result.openFromThisWeek?.orders.map((order) => order.orderNumber);

  const orders = [
    source('OVERDUE', 'SCHEDULED', '2026-10-13T06:00:00.000Z'),
    source('WORKING', 'IN_PROGRESS', '2026-10-16T06:00:00.000Z'),
    source('WALK-IN', 'INTAKE', null),
    source('SUNDAY', 'SCHEDULED', '2026-10-18T06:00:00.000Z'),
    source(
      'RUNS-ON',
      'IN_PROGRESS',
      '2026-10-16T06:00:00.000Z',
      '2026-10-19T10:00:00.000Z',
    ),
    source('NEXT', 'SCHEDULED', '2026-10-20T06:00:00.000Z'),
    {
      ...source('HOLD', 'SCHEDULED', '2026-10-13T06:00:00.000Z'),
      onlineHold: true,
    },
  ];

  it('lists on-floor and overdue cars without a day in the coming week, not counted on a weekday', () => {
    const result = buildOpenFromThisWeek(orders, window('2026-10-15'));

    expect(numbers(result)).toEqual(['WALK-IN', 'OVERDUE', 'WORKING']);
    expect(result.openFromThisWeek).toMatchObject({
      totalHours: 4.5,
      countedOnDate: null,
    });
    expect(result.countedRows).toEqual([]);
  });

  it('counts the hours on the first open day at the weekend, skipping a closed Monday', () => {
    const result = buildOpenFromThisWeek(
      orders,
      window('2026-10-17', ['2026-10-19']),
    );

    expect(result.openFromThisWeek?.countedOnDate).toBe('2026-10-20');
    expect(result.countedRows.map((row) => row.localDate)).toEqual([
      '2026-10-20',
      '2026-10-20',
      '2026-10-20',
      '2026-10-20',
    ]);
  });

  it('lists a running car whose planned end is on a closed Monday exactly once', () => {
    const week = window('2026-10-17', ['2026-10-19']);
    const result = buildOpenFromThisWeek(orders, week);
    const inGrid = orders.flatMap((order) => toCapacityOrderRows(order, week));

    expect(inGrid.map((row) => row.orderNumber)).not.toContain('RUNS-ON');
    expect(result.countedRows).toContainEqual(
      expect.objectContaining({
        orderNumber: 'RUNS-ON',
        localDate: '2026-10-20',
      }),
    );
    expect(numbers(result)).toEqual([
      'WALK-IN',
      'OVERDUE',
      'RUNS-ON',
      'WORKING',
    ]);
    expect(result.openFromThisWeek?.totalHours).toBe(6);
  });

  it('lists a car whose appointment window ends before Monday opens', () => {
    const early = {
      // No labour positions; ends 07:00 local, the bay opens 07:30.
      ...source(
        'EARLY-END',
        'IN_PROGRESS',
        '2026-10-16T06:00:00.000Z',
        '2026-10-19T05:00:00.000Z',
      ),
      tasks: [],
    };

    expect(
      numbers(buildOpenFromThisWeek([early], window('2026-10-17'))),
    ).toEqual(['EARLY-END']);
  });

  it('never lists finished orders, which the service also reads (AUT-3827)', () => {
    const finished = [
      source('DONE', 'COMPLETED', '2026-10-13T06:00:00.000Z'),
      source('BILLED', 'INVOICED', null),
    ];

    expect(
      buildOpenFromThisWeek(finished, window('2026-10-18')).openFromThisWeek,
    ).toBeNull();
  });

  it('counts nothing when the coming week has no open day', () => {
    const result = buildOpenFromThisWeek(
      orders,
      window('2026-10-18', nextWeek),
    );

    expect(result.openFromThisWeek?.countedOnDate).toBeNull();
    expect(result.countedRows).toEqual([]);
  });

  it('never lists an order that the shown week already counts', () => {
    const listed = numbers(
      buildOpenFromThisWeek(orders, window('2026-10-18')),
    ) as string[];
    const inGrid = orders
      .flatMap((order) => toCapacityOrderRows(order, window('2026-10-18')))
      .map((row) => row.orderNumber);

    expect(inGrid).toEqual(expect.arrayContaining(['RUNS-ON', 'NEXT']));
    expect(listed.filter((number) => inGrid.includes(number))).toEqual([]);
    expect(listed).toContain('OVERDUE');
    // Planned for today (Sunday) and not yet accepted: not overdue yet.
    expect(listed).not.toContain('SUNDAY');
  });

  it('is null without open cars and for every week but the coming one', () => {
    expect(
      buildOpenFromThisWeek([], window('2026-10-18')).openFromThisWeek,
    ).toBeNull();
    for (const today of ['2026-10-19', '2026-10-09']) {
      expect(
        buildOpenFromThisWeek(orders, window(today)).openFromThisWeek,
      ).toBeNull();
    }
  });
});

describe('AUT-3748 hours by task mechanic', () => {
  // A Monday; `today` is that day, so nothing is carried over or in the past.
  const DAY = '2026-10-12';
  const window = {
    timezone: 'Europe/Vienna',
    today: DAY,
    dates: [DAY],
    hoursFor: () => ({
      isClosed: false,
      openTime: '07:30',
      closeTime: '17:00',
    }),
  };
  const task = (
    mechanic_id: string | null,
    quantity: number,
    status = 'NOT_STARTED',
    title = 'Task',
  ) => ({
    title,
    mechanic_id,
    mechanic: mechanic_id ? { name: mechanic_id } : null,
    status,
    line_items: [{ type: 'LABOR', quantity: new Prisma.Decimal(quantity) }],
  });
  const order = (tasks: ReturnType<typeof task>[]) => ({
    id: 'o1',
    order_number: 'WO-1',
    status: 'IN_PROGRESS',
    bay_id: null,
    mechanic_id: 'lukas',
    mechanic: { name: 'lukas' },
    scheduled_start_at: new Date(`${DAY}T06:00:00.000Z`),
    scheduled_end_at: new Date(`${DAY}T10:00:00.000Z`),
    vehicle: { plate: null },
    tasks,
  });
  const split = order([
    task(null, 3, 'NOT_STARTED', 'Brakes'),
    task(null, 2, 'DONE', 'Oil'),
    task('florian', 4, 'NOT_STARTED', 'Clutch'),
  ]);

  it('WHEN the board counts a split order THEN only open tasks count, by task mechanic', () => {
    expect(plannedLaborHoursOnDay(split, window, DAY)).toEqual({
      hours: 7,
      byMechanic: [
        { mechanicId: null, hours: 3 },
        { mechanicId: 'florian', hours: 4 },
      ],
    });
  });

  it('WHEN every task is done THEN the board counts nothing, also without positions', () => {
    const done = order([task(null, 3, 'DONE')]);
    const noPositions = order([{ ...task(null, 0, 'DONE'), line_items: [] }]);
    expect(plannedLaborHoursOnDay(done, window, DAY).hours).toBe(0);
    expect(plannedLaborHoursOnDay(noPositions, window, DAY).hours).toBe(0);
  });

  it('WHEN the order has no positions THEN the appointment counts for the order mechanic', () => {
    expect(plannedLaborHoursOnDay(order([]), window, DAY)).toEqual({
      hours: 4,
      byMechanic: [{ mechanicId: null, hours: 4 }],
    });
  });

  it('WHEN capacity splits a row THEN full hours and own titles go to each task mechanic', () => {
    const rows = splitRowsByMechanic(toCapacityOrderRows(split, window));
    expect(
      rows.map((row) => [
        row.mechanicId,
        row.plannedLaborHours.toNumber(),
        row.taskTitles,
      ]),
    ).toEqual([
      ['lukas', 5, ['Brakes', 'Oil']],
      ['florian', 4, ['Clutch']],
    ]);
  });

  it('WHEN a row has no positions THEN it stays one row of the order mechanic', () => {
    const rows = splitRowsByMechanic(toCapacityOrderRows(order([]), window));
    expect(rows.map((row) => row.mechanicId)).toEqual(['lukas']);
  });
});
