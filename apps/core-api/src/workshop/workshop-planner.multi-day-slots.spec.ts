import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import {
  findMultiDaySlots,
  longestWorkdayMinutes,
} from './workshop-planner.multi-day-slots.js';
import type { FindWorkshopSlotsInput } from './workshop-planner.slots.js';
import { MAX_SCHEDULE_DAYS } from './workshop-schedule-instant.js';

// Pure engine with an injected clock: the literal dates are never compared with today.
// 2026-12-07 is a Monday; Vienna is UTC+1 then.
const openingHours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  id: `oh-${weekday}`,
  tenant_id: 'tenant-1',
  site_id: 'site-1',
  weekday,
  is_closed: weekday > 5,
  open_time: '07:30',
  close_time: '17:00',
  break_start: null,
  break_end: null,
})) as unknown as FindWorkshopSlotsInput['openingHours'];

function input(
  overrides: Partial<FindWorkshopSlotsInput> = {},
): FindWorkshopSlotsInput {
  return {
    timeZone: 'Europe/Vienna',
    slotMinutes: 30,
    range: {
      from: new Date('2026-12-06T23:00:00.000Z'),
      to: new Date('2026-12-27T23:00:00.000Z'),
    },
    durationMinutes: 600,
    bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 1 }],
    holidays: [],
    openingHours,
    orders: [],
    now: new Date('2026-12-06T23:00:00.000Z'),
    ...overrides,
  };
}

function booked(start: string, end: string) {
  return {
    id: 'order-1',
    order_number: 'WO-1',
    status: WorkshopOrderStatus.SCHEDULED,
    bay_id: 'bay-1',
    mechanic_id: null,
    scheduled_start_at: new Date(start),
    scheduled_end_at: new Date(end),
    vehicle: { id: 'v-1', make: 'VW', model: 'Golf', year: 2020 },
  } as unknown as FindWorkshopSlotsInput['orders'][number];
}

const first = (value: FindWorkshopSlotsInput, lastStart = '2026-12-13') => {
  const [slot] = findMultiDaySlots(value, lastStart);
  return slot && [slot.startAt.toISOString(), slot.endAt.toISOString()];
};

describe('longestWorkdayMinutes', () => {
  it('is the longest open day without its break', () => {
    const withBreak = openingHours.map((row) => ({
      ...row,
      break_start: '12:00',
      break_end: '12:30',
    }));
    const dates = ['2026-12-07', '2026-12-12'];
    expect(longestWorkdayMinutes(dates, { holidays: [], openingHours })).toBe(
      570,
    );
    expect(
      longestWorkdayMinutes(dates, {
        holidays: [],
        openingHours: withBreak,
      }),
    ).toBe(540);
  });

  it('is 0 when every day is closed', () => {
    expect(
      longestWorkdayMinutes(['2026-12-12'], { holidays: [], openingHours }),
    ).toBe(0);
  });
});

describe('findMultiDaySlots', () => {
  it('carries 10 h over to the next morning', () => {
    expect(first(input())).toEqual([
      '2026-12-07T06:30:00.000Z',
      '2026-12-08T07:00:00.000Z',
    ]);
  });

  it('carries 12 h over to the next day', () => {
    expect(first(input({ durationMinutes: 720 }))).toEqual([
      '2026-12-07T06:30:00.000Z',
      '2026-12-08T09:00:00.000Z',
    ]);
  });

  it('skips the weekend and a holiday', () => {
    const holidays = [
      {
        observed_on: new Date('2026-12-14T00:00:00.000Z'),
        repeats_annually: false,
        is_closed: true,
        open_time: null,
        close_time: null,
        name: 'Closed',
      },
    ] as unknown as FindWorkshopSlotsInput['holidays'];
    const fromFriday = input({
      holidays,
      range: {
        from: new Date('2026-12-10T23:00:00.000Z'),
        to: new Date('2026-12-27T23:00:00.000Z'),
      },
    });

    expect(first(fromFriday)).toEqual([
      '2026-12-11T06:30:00.000Z',
      '2026-12-15T07:00:00.000Z',
    ]);
  });

  // Closed from 24.12. on: a 10 h job started on 23.12. would end more than 14 days later.
  it.each(['2027-01-06', '2027-01-05'])(
    'offers no window longer than the booking limit when closed until %s',
    (lastClosedDay) => {
      const closedDates: string[] = [];
      for (
        let day = new Date('2026-12-24T00:00:00.000Z');
        day <= new Date(`${lastClosedDay}T00:00:00.000Z`);
        day = new Date(day.getTime() + 86_400_000)
      ) {
        closedDates.push(day.toISOString().slice(0, 10));
      }
      const holidays = closedDates.map((date) => ({
        observed_on: new Date(`${date}T00:00:00.000Z`),
        repeats_annually: false,
        is_closed: true,
        open_time: null,
        close_time: null,
        name: 'Closed',
      })) as unknown as FindWorkshopSlotsInput['holidays'];
      const beforeClosure = input({
        holidays,
        range: {
          from: new Date('2026-12-22T23:00:00.000Z'),
          to: new Date('2027-01-24T23:00:00.000Z'),
        },
        now: new Date('2026-12-22T23:00:00.000Z'),
      });

      const slots = findMultiDaySlots(beforeClosure, '2027-01-10');

      const reopened = new Date(`${lastClosedDay}T06:30:00.000Z`);
      reopened.setUTCDate(reopened.getUTCDate() + 1);
      expect(slots[0].startAt).toEqual(reopened);
      for (const slot of slots) {
        expect(
          slot.endAt.getTime() - slot.startAt.getTime(),
        ).toBeLessThanOrEqual(MAX_SCHEDULE_DAYS * 86_400_000);
      }
    },
  );

  it('does not run over a booking and takes the next free start', () => {
    const orders = [
      booked('2026-12-08T06:30:00.000Z', '2026-12-08T08:00:00.000Z'),
    ];

    expect(first(input({ orders }))).toEqual([
      '2026-12-08T08:00:00.000Z',
      '2026-12-09T08:30:00.000Z',
    ]);
  });

  it('needs mechanic time on every day for that day’s share', () => {
    const mechanicFreeMinutes = new Map([
      ['2026-12-07', 570],
      ['2026-12-08', 0],
      ['2026-12-09', 570],
      ['2026-12-10', 570],
    ]);

    expect(first(input({ mechanicFreeMinutes }))?.[0]).toBe(
      '2026-12-09T06:30:00.000Z',
    );
  });

  it('offers a lift before the wash bay at the same start', () => {
    const bays: FindWorkshopSlotsInput['bays'] = [
      { id: 'wash', kind: 'WASH', sort_order: 1 },
      { id: 'lift', kind: 'LIFT', sort_order: 2 },
    ];

    expect(
      findMultiDaySlots(input({ bays }), '2026-12-07').map((s) => s.bayId),
    ).toEqual(['lift', 'wash']);
  });

  it('proposes nothing after the last start date', () => {
    expect(findMultiDaySlots(input(), '2026-12-06')).toEqual([]);
  });
});
