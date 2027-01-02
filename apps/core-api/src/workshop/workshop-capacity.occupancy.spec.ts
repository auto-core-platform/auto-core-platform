import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildCapacityBays,
  toCapacityOrderRows,
  type CapacitySourceOrder,
} from './workshop-capacity.helpers.js';
import { withBayOccupancy } from './workshop-capacity.occupancy.js';
import type { EffectiveHours } from './workshop-planner.hours.js';

// Monday 2026-10-12 to Wednesday; Europe/Vienna is UTC+2 on these days.
const dates = ['2026-10-12', '2026-10-13', '2026-10-14'];
const open: EffectiveHours = {
  isClosed: false,
  openTime: '07:30',
  closeTime: '17:00',
};
const NOW = new Date('2026-10-12T04:00:00.000Z');

function order(
  start: string,
  end: string,
  labor: string,
  overrides: Partial<CapacitySourceOrder> = {},
): CapacitySourceOrder {
  return {
    id: `o-${start}`,
    order_number: `WO-${start}`,
    status: 'SCHEDULED',
    bay_id: 'bay-1',
    mechanic_id: null,
    scheduled_start_at: new Date(start),
    scheduled_end_at: new Date(end),
    vehicle: { plate: null },
    tasks: [{ line_items: [{ quantity: new Prisma.Decimal(labor) }] }],
    ...overrides,
  };
}

function cells(
  orders: CapacitySourceOrder[],
  options: { today?: string; now?: Date; hours?: EffectiveHours } = {},
) {
  const hours = options.hours ?? open;
  const week = {
    timezone: 'Europe/Vienna',
    today: options.today ?? dates[0],
    dates,
    hoursFor: () => hours,
  };
  const rows = orders.flatMap((source) =>
    withBayOccupancy(
      toCapacityOrderRows(source, week),
      source,
      week,
      options.now ?? NOW,
    ),
  );
  const [bay] = buildCapacityBays({
    bays: [
      {
        id: 'bay-1',
        name: 'Bay 1',
        kind: 'OTHER',
        sortOrder: 1,
        isActive: true,
      },
    ],
    days: dates.map((date) => ({ date, hours })),
    orders: rows,
  });
  return bay.days;
}

describe('workshop-capacity.occupancy (AUT-3824)', () => {
  it.each(['1', '6'])(
    'counts 08:00-16:00 as 1.5 h free with %s labor hours',
    (labor) => {
      const [monday] = cells([
        order('2026-10-12T06:00:00Z', '2026-10-12T14:00:00Z', labor),
      ]);

      expect(monday).toMatchObject({
        bookedHours: 8,
        freeHours: 1.5,
        isOverbooked: false,
        overloadHours: 0,
      });
    },
  );

  it('shows 0 h free on the middle day of a multi-day appointment', () => {
    const [first, middle, last] = cells([
      order('2026-10-12T12:00:00Z', '2026-10-14T08:00:00Z', '10'),
    ]);

    expect(first).toMatchObject({ freeHours: 6.5, isOverbooked: false });
    expect(middle).toMatchObject({
      bookedHours: 9.5,
      freeHours: 0,
      isOverbooked: false,
    });
    expect(last).toMatchObject({ freeHours: 7, isOverbooked: false });
  });

  it('flags labor hours beyond the appointment time while the rest stays free', () => {
    const [monday] = cells([
      order('2026-10-12T06:00:00Z', '2026-10-12T08:00:00Z', '3.5'),
    ]);

    expect(monday).toMatchObject({
      bookedHours: 2,
      freeHours: 7.5,
      isOverbooked: true,
      overloadHours: 1.5,
    });
  });

  it('shares the excess of a multi-day appointment over its days', () => {
    // 3 h + 9.5 h + 2.5 h standing time, 18 h labor.
    const days = cells([
      order('2026-10-12T12:00:00Z', '2026-10-14T08:00:00Z', '18'),
    ]);

    expect(days.map((day) => day.overloadHours)).toEqual([0.6, 1.9, 0.5]);
  });

  it('counts overlapping appointments once and leaves the break out', () => {
    const [monday] = cells(
      [
        order('2026-10-12T06:00:00Z', '2026-10-12T12:00:00Z', '1'),
        order('2026-10-12T08:00:00Z', '2026-10-12T13:00:00Z', '1'),
      ],
      { hours: { ...open, breakStart: '12:00', breakEnd: '12:30' } },
    );

    expect(monday).toMatchObject({
      capacityHours: 9,
      bookedHours: 6.5,
      freeHours: 2.5,
    });
  });

  it('keeps an empty day free', () => {
    const [monday] = cells([]);

    expect(monday).toMatchObject({
      bookedHours: 0,
      freeHours: 9.5,
      isOverbooked: false,
    });
  });

  it('keeps the planned appointment on past days of an order still on the floor', () => {
    const [monday] = cells(
      [
        order('2026-10-12T06:00:00Z', '2026-10-12T08:00:00Z', '1', {
          status: 'IN_PROGRESS',
        }),
      ],
      { today: '2026-10-19', now: new Date('2026-10-19T08:00:00Z') },
    );

    expect(monday).toMatchObject({ bookedHours: 2, freeHours: 7.5 });
  });

  // 61 and more days back the day walk from the planned start ends before today.
  it.each(['2026-10-12', '2026-08-13', '2026-06-01'])(
    'holds the bay all day without overload for an order on the floor planned on %s',
    (plannedDay) => {
      const [, tuesday] = cells(
        [
          order(`${plannedDay}T06:00:00Z`, `${plannedDay}T08:00:00Z`, '6', {
            status: 'IN_PROGRESS',
          }),
        ],
        { today: '2026-10-13', now: new Date('2026-10-13T08:00:00Z') },
      );

      expect(tuesday).toMatchObject({
        bookedHours: 9.5,
        freeHours: 0,
        isOverbooked: false,
        overloadHours: 0,
      });
    },
  );

  it.each(['2026-10-19', '2026-12-22'])(
    'compares a past week with the appointment alone when today is %s',
    (today) => {
      const [, tuesday] = cells(
        [
          order('2026-10-13T06:00:00Z', '2026-10-13T16:00:00Z', '10', {
            status: 'IN_PROGRESS',
          }),
        ],
        { today, now: new Date(`${today}T08:00:00Z`) },
      );

      expect(tuesday).toMatchObject({ bookedHours: 9, overloadHours: 1 });
    },
  );

  it.each([
    ['a walk-in', { scheduled_start_at: null, scheduled_end_at: null }],
    ['an order overdue since Monday', {}],
  ])(
    'keeps the bay occupied on the day %s is completed',
    (_label, overrides) => {
      const [, tuesday] = cells(
        [
          order('2026-10-12T06:00:00Z', '2026-10-12T08:00:00Z', '1', {
            status: 'COMPLETED',
            completedOn: '2026-10-13',
            ...overrides,
          }),
        ],
        { today: '2026-10-13', now: new Date('2026-10-13T10:00:00Z') },
      );

      expect(tuesday).toMatchObject({
        bookedHours: 9.5,
        freeHours: 0,
        isOverbooked: false,
      });
    },
  );

  it('counts a finished appointment as planned', () => {
    const [monday] = cells(
      [
        order('2026-10-12T06:00:00Z', '2026-10-12T08:00:00Z', '3', {
          status: 'INVOICED',
          completedOn: '2026-10-12',
        }),
      ],
      { today: '2026-10-13', now: new Date('2026-10-13T10:00:00Z') },
    );

    expect(monday).toMatchObject({
      bookedHours: 2,
      freeHours: 7.5,
      overloadHours: 1,
    });
  });
});

describe('workshop-capacity.occupancy blocking window (AUT-3845)', () => {
  const planned = ['2026-10-12T06:00:00Z', '2026-10-12T14:00:00Z'] as const;
  const blockOf = (day: ReturnType<typeof cells>[number]) => [
    day.orders[0]?.blocksFrom,
    day.orders[0]?.blocksUntil,
  ];

  it('reports the appointment end, not start plus labor hours', () => {
    const [monday] = cells([order(planned[0], planned[1], '2')]);

    expect(monday.orders[0]?.scheduledEndAt).toBe('2026-10-12T14:00:00.000Z');
    expect(blockOf(monday)).toEqual([
      '2026-10-12T06:00:00.000Z',
      '2026-10-12T14:00:00.000Z',
    ]);
  });

  it('blocks nothing once finished', () => {
    const [monday] = cells([
      order(planned[0], planned[1], '2', { status: 'COMPLETED' }),
    ]);

    expect(blockOf(monday)).toEqual([null, null]);
  });

  it('holds today until closing for a car that is overdue on the floor', () => {
    const [, tuesday] = cells(
      [order(planned[0], planned[1], '2', { status: 'IN_PROGRESS' })],
      { today: '2026-10-13', now: new Date('2026-10-13T08:00:00Z') },
    );

    expect(blockOf(tuesday)).toEqual([
      '2026-10-13T05:30:00.000Z',
      '2026-10-13T15:00:00.000Z',
    ]);
  });
});
