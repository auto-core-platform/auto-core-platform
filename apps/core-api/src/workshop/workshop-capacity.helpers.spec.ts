import { Prisma } from '@prisma/client';
import {
  buildCapacityBays,
  buildCapacityDays,
  buildUnassignedCells,
  openWindowHours,
  toCapacityOrderRow,
  type CapacityOrderRow,
  type CapacitySourceOrder,
} from './workshop-capacity.helpers.js';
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
  { id: 'bay-1', name: 'Bay 1', sortOrder: 1 },
  { id: 'bay-2', name: 'Bay 2', sortOrder: 2 },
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
    scheduledStartAt: new Date('2026-10-12T06:00:00.000Z'),
    carriedOverFrom: null,
    ...overrides,
  };
}

describe('workshop-capacity.helpers', () => {
  describe('openWindowHours', () => {
    it('returns the length of the open window in hours', () => {
      expect(openWindowHours(weekdayHours).toNumber()).toBe(9.5);
      expect(openWindowHours(saturdayHours).toNumber()).toBe(4);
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
        buildCapacityDays([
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
        ]),
      ).toEqual([
        {
          date: '2026-10-12',
          isClosed: false,
          openTime: '07:30',
          closeTime: '17:00',
          capacityHours: 9.5,
          bookedHours: 0,
          holidayName: null,
        },
        {
          date: '2026-10-26',
          isClosed: true,
          openTime: null,
          closeTime: null,
          capacityHours: 0,
          bookedHours: 0,
          holidayName: 'Nationalfeiertag',
        },
      ]);
    });
  });

  describe('buildCapacityBays', () => {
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
          }),
          row({
            orderId: 'early',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            plannedLaborHours: new Prisma.Decimal('1'),
            scheduledStartAt: new Date('2026-10-12T06:00:00.000Z'),
          }),
          row({
            orderId: 'on-floor',
            bayId: 'bay-1',
            localDate: '2026-10-12',
            occupancyKind: 'UNSCHEDULED_ON_FLOOR',
            scheduledStartAt: null,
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
      const days = buildCapacityDays([monday], [unassigned]);
      const [bay1] = buildCapacityBays({
        bays,
        days: [monday],
        orders: [unassigned],
      });

      expect(days[0].bookedHours).toBe(0.4);
      expect(bay1.days[0].bookedHours).toBe(0);
    });
  });

  describe('toCapacityOrderRow', () => {
    const week = {
      timezone: 'Europe/Vienna',
      today: '2026-10-14',
      dates: ['2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17', '2026-10-18'],
    };

    function source(
      overrides: Partial<CapacitySourceOrder> = {},
    ): CapacitySourceOrder {
      return {
        id: 'o-src',
        order_number: 'WO-SRC',
        status: 'SCHEDULED',
        bay_id: 'bay-1',
        scheduled_start_at: new Date('2026-10-12T06:00:00.000Z'),
        vehicle: { plate: 'W-SRC' },
        tasks: [
          { line_items: [{ quantity: new Prisma.Decimal('2.5') }] },
          { line_items: [{ quantity: new Prisma.Decimal('1.5') }] },
        ],
        ...overrides,
      };
    }

    it('keeps a Sunday order in the week and counts every order of the week once', () => {
      const sunday = toCapacityOrderRow(
        source({ id: 'o-sun', scheduled_start_at: new Date('2026-10-18T08:00:00.000Z') }),
        week,
      );
      const monday = toCapacityOrderRow(source({ id: 'o-mon' }), week);
      const rows = [sunday, monday].filter((row) => row !== null);

      expect(sunday).toMatchObject({ orderId: 'o-sun', localDate: '2026-10-18' });
      expect(rows).toHaveLength(2);

      const closedSunday = {
        date: '2026-10-18',
        hours: { isClosed: true, openTime: null, closeTime: null, holidayName: null },
      } as unknown as Parameters<typeof buildCapacityBays>[0]['days'][number];
      const [bay1] = buildCapacityBays({
        bays: [{ id: 'bay-1', name: 'Bay 1', sortOrder: 1 }],
        days: [closedSunday],
        orders: rows,
      });
      expect(bay1.days[0].orders.map((order) => order.orderId)).toEqual(['o-sun']);
      expect(bay1.days[0]).toMatchObject({ capacityHours: 0, isOverbooked: true });
    });

    it('counts a timed order on its local day in the site timezone and sums every task', () => {
      // 22:30Z on Monday is 00:30 on Tuesday in Vienna (CEST).
      const row = toCapacityOrderRow(
        source({ scheduled_start_at: new Date('2026-10-12T22:30:00.000Z') }),
        { ...week, today: '2026-10-12' },
      );

      expect(row).toMatchObject({
        orderId: 'o-src',
        orderNumber: 'WO-SRC',
        bayId: 'bay-1',
        localDate: '2026-10-13',
        plate: 'W-SRC',
        occupancyKind: 'BOOKING',
        carriedOverFrom: null,
      });
      expect(row?.plannedLaborHours.toNumber()).toBe(4);
    });

    it('counts unscheduled work already on the floor against today', () => {
      const row = toCapacityOrderRow(
        source({ scheduled_start_at: null, status: 'IN_PROGRESS' }),
        week,
      );

      expect(row).toMatchObject({
        localDate: '2026-10-14',
        occupancyKind: 'UNSCHEDULED_ON_FLOOR',
        scheduledStartAt: null,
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
        expect(
          toCapacityOrderRow(source({ bay_id: null, ...overrides }), week),
        ).toMatchObject({ bayId: null, localDate, occupancyKind });
      },
    );

    it('shows an unscheduled order without a bay in the cell of today', () => {
      const unscheduled = toCapacityOrderRow(
        source({
          bay_id: null,
          scheduled_start_at: null,
          status: 'INTAKE',
          tasks: [{ line_items: [{ quantity: new Prisma.Decimal('0.4') }] }],
        }),
        week,
      );
      if (!unscheduled) {
        throw new Error('expected a row');
      }
      const cells = buildUnassignedCells({
        days: week.dates.map((date) => ({ date, hours: weekdayHours })),
        orders: [unscheduled],
      });

      expect(cells.filter((cell) => cell.orders.length > 0)).toEqual([
        expect.objectContaining({ date: '2026-10-14', bookedHours: 0.4 }),
      ]);
    });

    it('carries an in-progress order from before the week over to today and keeps its hours', () => {
      const row = toCapacityOrderRow(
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
      const row = toCapacityOrderRow(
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
      const row = toCapacityOrderRow(source(), {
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
        toCapacityOrderRow(
          source({ scheduled_start_at: new Date('2026-10-14T06:00:00.000Z') }),
          week,
        ),
      ).toMatchObject({ localDate: '2026-10-14', carriedOverFrom: null });
      expect(
        toCapacityOrderRow(
          source({ scheduled_start_at: new Date('2026-10-16T06:00:00.000Z') }),
          week,
        ),
      ).toMatchObject({ localDate: '2026-10-16', carriedOverFrom: null });
    });

    it('counts carried-over hours in the cell load of today', () => {
      const carried = toCapacityOrderRow(
        source({
          status: 'IN_PROGRESS',
          scheduled_start_at: new Date('2026-10-05T06:00:00.000Z'),
        }),
        week,
      );
      const [bay] = buildCapacityBays({
        bays: [bays[0]],
        days: [{ date: '2026-10-14', hours: weekdayHours }],
        orders: carried ? [carried] : [],
      });

      expect(bay.days[0]).toMatchObject({
        bookedHours: 4,
        freeHours: 5.5,
      });
      expect(bay.days[0].orders[0]).toMatchObject({
        orderNumber: 'WO-SRC',
        carriedOverFrom: '2026-10-05',
      });
    });

    it('drops orders outside the week', () => {
      expect(
        toCapacityOrderRow(
          source({ scheduled_start_at: new Date('2026-10-19T06:00:00.000Z') }),
          week,
        ),
      ).toBeNull();
    });
  });
});
