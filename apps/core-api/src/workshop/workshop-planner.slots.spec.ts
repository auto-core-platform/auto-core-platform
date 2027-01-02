import { describe, expect, it } from 'vitest';
import { WorkshopOrderStatus } from '@prisma/client';
import type { PlannerBookableOrder } from './workshop-planner.bookings.js';
import {
  findWorkshopSlots,
  halfOpenOverlaps,
} from './workshop-planner.slots.js';

const TZ = 'Europe/Vienna';
const OPENINGS = [
  {
    id: 'oh-1',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 1,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-2',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 2,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-3',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 3,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-4',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 4,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-5',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 5,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-6',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 6,
    is_closed: false,
    open_time: '08:00',
    close_time: '12:00',
    break_start: null,
    break_end: null,
  },
  {
    id: 'oh-7',
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday: 7,
    is_closed: true,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  },
] as const;

function order(
  partial: Partial<PlannerBookableOrder> & { id: string; bay_id: string },
): PlannerBookableOrder {
  return {
    order_number: 'WO-1',
    status: WorkshopOrderStatus.SCHEDULED,
    mechanic_id: null,
    mechanic: null,
    customer: null,
    vehicle: {
      id: 'v-1',
      make: 'VW',
      model: 'Golf',
      year: 2020,
      plate: 'W-1',
    },
    scheduled_start_at: null,
    scheduled_end_at: null,
    ...partial,
  };
}

describe('workshop-planner.slots', () => {
  describe('halfOpenOverlaps', () => {
    it('treats adjacent windows as non-overlapping', () => {
      const a = {
        start: new Date('2026-10-10T08:00:00.000Z'),
        end: new Date('2026-10-10T09:00:00.000Z'),
      };
      const b = {
        start: new Date('2026-10-10T09:00:00.000Z'),
        end: new Date('2026-10-10T10:00:00.000Z'),
      };
      expect(halfOpenOverlaps(a, b)).toBe(false);
      expect(halfOpenOverlaps(b, a)).toBe(false);
    });
  });

  describe('findWorkshopSlots', () => {
    it('offers no slot that starts before now (AUT-2517)', () => {
      // Vienna Mon 2026-08-24, now = 12:10 local (10:10Z)
      const now = new Date('2026-08-24T10:10:00.000Z');
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-08-24T00:00:00.000Z'),
          to: new Date('2026-08-25T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [],
        now,
      });
      expect(slots.length).toBeGreaterThan(0);
      expect(slots.some((slot) => slot.startAt < now)).toBe(false);
      expect(slots[0].startAt.toISOString()).toBe('2026-08-24T10:30:00.000Z');
    });

    it('skips fully closed holidays', () => {
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-10-26T00:00:00.000Z'),
          to: new Date('2026-10-27T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [
          {
            name: 'Nationalfeiertag',
            observed_on: new Date('2026-10-26T00:00:00.000Z'),
            repeats_annually: false,
            is_closed: true,
            open_time: null,
            close_time: null,
          } as never,
        ],
        openingHours: [...OPENINGS],
        orders: [],
        now: new Date('2026-10-25T10:00:00.000Z'),
      });
      expect(slots).toEqual([]);
    });

    it('snaps the first cursor to the opening grid at or after from (Vienna Mon 2026-08-24)', () => {
      const rangeFrom = new Date('2026-08-24T06:10:00.000Z');
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: rangeFrom,
          to: new Date('2026-08-25T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [],
        now: new Date('2026-08-23T10:00:00.000Z'),
      });
      expect(slots[0]).toEqual({
        bayId: 'bay-1',
        startAt: new Date('2026-08-24T06:30:00.000Z'),
        endAt: new Date('2026-08-24T07:30:00.000Z'),
      });
      const badStarts = [
        '2026-08-24T06:10:00.000Z',
        '2026-08-24T06:40:00.000Z',
      ];
      for (const iso of badStarts) {
        expect(slots.some((s) => s.startAt.toISOString() === iso)).toBe(false);
      }
    });

    it('starts the first 30-minute slot after a booking that opens the day (AUT-3828)', () => {
      const [first] = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 30,
        range: {
          from: new Date('2026-08-24T00:00:00.000Z'),
          to: new Date('2026-08-25T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [
          order({
            id: 'wo-1',
            bay_id: 'bay-1',
            scheduled_start_at: new Date('2026-08-24T05:30:00.000Z'),
            scheduled_end_at: new Date('2026-08-24T08:00:00.000Z'),
          }),
        ],
        now: new Date('2026-08-23T10:00:00.000Z'),
      });
      expect(first.startAt).toEqual(new Date('2026-08-24T08:00:00.000Z'));
    });

    it('offers a slot immediately after an adjacent booking ends', () => {
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-08-24T00:00:00.000Z'),
          to: new Date('2026-08-25T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [
          order({
            id: 'wo-1',
            bay_id: 'bay-1',
            scheduled_start_at: new Date('2026-08-24T05:30:00.000Z'),
            scheduled_end_at: new Date('2026-08-24T06:30:00.000Z'),
          }),
        ],
        now: new Date('2026-08-23T10:00:00.000Z'),
      });
      expect(slots).toContainEqual({
        bayId: 'bay-1',
        startAt: new Date('2026-08-24T06:30:00.000Z'),
        endAt: new Date('2026-08-24T07:30:00.000Z'),
      });
    });

    it('blocks slots that overlap unscheduled floor occupancy for today', () => {
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-08-21T00:00:00.000Z'),
          to: new Date('2026-08-22T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [
          order({
            id: 'wo-floor',
            bay_id: 'bay-1',
            status: WorkshopOrderStatus.INTAKE,
          }),
        ],
        now: new Date('2026-08-21T10:00:00.000Z'),
      });
      expect(
        slots.some(
          (slot) =>
            slot.startAt < new Date('2026-08-21T15:00:00.000Z') &&
            slot.endAt > new Date('2026-08-21T05:30:00.000Z'),
        ),
      ).toBe(false);
    });

    it('aligns opening hours across the DST fall-back in Vienna', () => {
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-10-26T00:00:00.000Z'),
          to: new Date('2026-10-27T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [],
        openingHours: [...OPENINGS],
        orders: [],
        now: new Date('2026-10-25T10:00:00.000Z'),
      });
      expect(slots[0]).toEqual({
        bayId: 'bay-1',
        startAt: new Date('2026-10-26T06:30:00.000Z'),
        endAt: new Date('2026-10-26T07:30:00.000Z'),
      });
    });

    it('honours shortened holiday opening hours', () => {
      const slots = findWorkshopSlots({
        timeZone: TZ,
        slotMinutes: 30,
        durationMinutes: 60,
        range: {
          from: new Date('2026-12-24T00:00:00.000Z'),
          to: new Date('2026-12-25T00:00:00.000Z'),
        },
        bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
        holidays: [
          {
            name: 'Heiligabend',
            observed_on: new Date('2026-12-24T00:00:00.000Z'),
            repeats_annually: false,
            is_closed: false,
            open_time: '08:00',
            close_time: '12:00',
            break_start: null,
            break_end: null,
          } as never,
        ],
        openingHours: [...OPENINGS],
        orders: [],
        now: new Date('2026-12-23T10:00:00.000Z'),
      });
      const last = slots.at(-1);
      expect(last?.startAt).toEqual(new Date('2026-12-24T10:00:00.000Z'));
      expect(last?.endAt).toEqual(new Date('2026-12-24T11:00:00.000Z'));
    });
  });
});

describe('findWorkshopSlots mechanic hours (AUT-3825)', () => {
  const search = (mechanicFreeMinutes?: ReadonlyMap<string, number>) =>
    findWorkshopSlots({
      timeZone: TZ,
      slotMinutes: 60,
      durationMinutes: 120,
      // Monday and Tuesday; `now` is injected before both.
      range: {
        from: new Date('2026-08-23T22:00:00.000Z'),
        to: new Date('2026-08-25T22:00:00.000Z'),
      },
      bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
      holidays: [],
      openingHours: [...OPENINGS],
      orders: [],
      mechanicFreeMinutes,
      now: new Date('2026-08-23T10:00:00.000Z'),
    });
  const days = (slots: { startAt: Date }[]) => [
    ...new Set(slots.map((slot) => slot.startAt.toISOString().slice(0, 10))),
  ];

  it('offers only days with enough free mechanic time for the duration', () => {
    const free = new Map([
      ['2026-08-24', 119],
      ['2026-08-25', 120],
    ]);

    expect(days(search(free))).toEqual(['2026-08-25']);
  });

  it('offers every open day when the site has no mechanics', () => {
    expect(days(search())).toEqual(['2026-08-24', '2026-08-25']);
  });
});

describe('findWorkshopSlots lunch break (AUT-3440)', () => {
  // Mon 2026-08-24 to Fri 2026-08-28, 07:30-17:00 Vienna (UTC+2); `now` is injected before the week.
  const DAYS = 5;
  const search = (hours: number, withBreak: boolean) =>
    findWorkshopSlots({
      timeZone: TZ,
      slotMinutes: 30,
      durationMinutes: hours * 60,
      range: {
        from: new Date('2026-08-23T22:00:00.000Z'),
        to: new Date('2026-08-28T22:00:00.000Z'),
      },
      bays: [{ id: 'bay-1', kind: 'LIFT', sort_order: 0 }],
      holidays: [],
      openingHours: OPENINGS.map((row) =>
        withBreak ? { ...row, break_start: '12:00', break_end: '13:00' } : row,
      ),
      orders: [],
      now: new Date('2026-08-23T10:00:00.000Z'),
    });
  const clock = (at: Date) =>
    at.toLocaleTimeString('de-AT', {
      timeZone: TZ,
      hour: '2-digit',
      minute: '2-digit',
    });
  const monday = (slots: { startAt: Date; endAt: Date }[]) =>
    slots
      .filter((slot) => slot.startAt.toISOString().startsWith('2026-08-24'))
      .map((slot) => `${clock(slot.startAt)}-${clock(slot.endAt)}`);

  it.each([
    { hours: 2, without: 16, withPause: 14 },
    { hours: 4, without: 12, withPause: 10 },
    { hours: 5, without: 10, withPause: 8 },
    { hours: 8, without: 4, withPause: 2 },
  ])(
    'WHEN $hours hours are searched with and without break THEN every open day has times',
    ({ hours, without, withPause }) => {
      expect(search(hours, false)).toHaveLength(without * DAYS);
      expect(search(hours, true)).toHaveLength(withPause * DAYS);
    },
  );

  it('WHEN 5 hours start at 08:00 with a 12-13 break THEN the appointment ends at 14:00', () => {
    expect(monday(search(5, true))).toContain('08:00-14:00');
  });

  it('WHEN 8 hours are searched with a break THEN only 07:30 and 08:00 fit', () => {
    expect(monday(search(8, true))).toEqual(['07:30-16:30', '08:00-17:00']);
  });

  it('WHEN short work is searched THEN no time starts or ends inside the break', () => {
    const times = monday(search(2, true));

    // Ending at the break's start and starting at its end stay unchanged.
    expect(times).toEqual(
      expect.arrayContaining(['10:00-12:00', '11:00-14:00', '13:00-15:00']),
    );
    for (const time of times) {
      const [start, end] = time.split('-');
      expect(start >= '12:00' && start < '13:00').toBe(false);
      expect(end > '12:00' && end <= '13:00').toBe(false);
    }
  });
});

describe('findWorkshopSlots bay order at the same start (AUT-3842)', () => {
  // Monday; `now` is injected before it. The ids sort against the expected order on purpose.
  const firstAt = (bays: Parameters<typeof findWorkshopSlots>[0]['bays']) => {
    const slots = findWorkshopSlots({
      timeZone: TZ,
      slotMinutes: 60,
      durationMinutes: 180,
      range: {
        from: new Date('2026-08-23T22:00:00.000Z'),
        to: new Date('2026-08-24T22:00:00.000Z'),
      },
      bays,
      holidays: [],
      openingHours: [...OPENINGS],
      orders: [],
      now: new Date('2026-08-23T10:00:00.000Z'),
    });
    return slots
      .filter((slot) => slot.startAt.getTime() === slots[0].startAt.getTime())
      .map((slot) => slot.bayId);
  };

  it('WHEN no bay is selected THEN lifts come before the alignment rig and the wash bay', () => {
    expect(
      firstAt([
        { id: 'a-rig', kind: 'ALIGNMENT', sort_order: 0 },
        { id: 'b-wash', kind: 'WASH', sort_order: 1 },
        { id: 'c-other', kind: 'OTHER', sort_order: 2 },
        { id: 'd-lift', kind: 'LIFT', sort_order: 3 },
      ]),
    ).toEqual(['d-lift', 'c-other', 'a-rig', 'b-wash']);
  });

  it('WHEN two lifts are free THEN the order from the settings decides, not the id', () => {
    expect(
      firstAt([
        { id: 'z-lift', kind: 'LIFT', sort_order: 1 },
        { id: 'a-lift', kind: 'LIFT', sort_order: 2 },
      ]),
    ).toEqual(['z-lift', 'a-lift']);
  });

  it('WHEN two lifts share a position THEN the loaded order (by name) stays', () => {
    expect(
      firstAt([
        { id: 'z-lift', kind: 'LIFT', sort_order: 0 },
        { id: 'a-lift', kind: 'LIFT', sort_order: 0 },
      ]),
    ).toEqual(['z-lift', 'a-lift']);
  });
});
