import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopPublicAppointmentSlotService } from './workshop-public-appointment-slot.service.js';
import type { WorkshopSettingsService } from './workshop-settings.service.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

function openingHours() {
  return Array.from({ length: 7 }, (_, weekday) => ({
    id: `h-${weekday}`,
    tenant_id: 'tenant-1',
    site_id: 'site-1',
    weekday,
    is_closed: false,
    open_time: '06:00',
    close_time: '20:00',
  }));
}

/**
 * 11:00 UTC, `daysAhead` days from now (moved on to Monday-Friday: weekends are not fully open), on the half-hour
 * grid in Vienna in both DST states.
 */
function start(daysAhead: number, minutes = 0): Date {
  const day = new Date(Date.now() + daysAhead * DAY_MS);
  while ([0, 6].includes(day.getUTCDay())) day.setTime(day.getTime() + DAY_MS);
  day.setUTCHours(11, minutes, 0, 0);
  // Opening hours cover weekdays only: roll a weekend date forward to Monday.
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) {
    day.setTime(day.getTime() + DAY_MS);
  }
  return day;
}

function build(
  options: {
    lunchBreak?: boolean;
    orders?: unknown[];
    holds?: unknown[];
    type?: unknown;
    employees?: unknown[];
  } = {},
) {
  const prisma = {
    bay: {
      findMany: vi.fn().mockResolvedValue([
        { id: 'bay-b', sort_order: 2 },
        { id: 'bay-a', sort_order: 1 },
      ]),
    },
    workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
    domainEvent: { findMany: vi.fn().mockResolvedValue([]) },
    employee: {
      findMany: vi.fn().mockResolvedValue(options.employees ?? []),
    },
    employeeProductivity: { findMany: vi.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    workshopOrder: {
      findMany: vi.fn().mockResolvedValue(options.orders ?? []),
    },
    workshopBookingRequest: {
      findMany: vi.fn().mockResolvedValue(options.holds ?? []),
    },
    workshopAppointmentType: {
      findFirst: vi.fn().mockResolvedValue(options.type ?? null),
    },
  };
  const settings = {
    getSettingsForSite: vi.fn().mockResolvedValue({
      timezone: 'Europe/Vienna',
      slot_minutes: 30,
      openingHours: openingHours().map((row) =>
        options.lunchBreak
          ? { ...row, break_start: '12:00', break_end: '13:00' }
          : row,
      ),
    }),
  };
  const service = new WorkshopPublicAppointmentSlotService(
    prisma as unknown as PrismaService,
    settings as unknown as WorkshopSettingsService,
  );
  return { service, prisma };
}

describe('WorkshopPublicAppointmentSlotService', () => {
  it('scopes every query to the explicit tenant and site and holds no request context', async () => {
    const { service, prisma } = build();
    await service.listSlots('tenant-x', 'site-x', {
      from: start(3).toISOString(),
      to: new Date(start(3).getTime() + DAY_MS).toISOString(),
      durationMinutes: 60,
    });
    for (const query of [
      prisma.bay.findMany,
      prisma.workshopHoliday.findMany,
      prisma.workshopOrder.findMany,
    ]) {
      expect(query).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-x',
            site_id: 'site-x',
          }),
        }),
      );
    }
    // Built with prisma and settings only: there is no context to read.
    expect(service.constructor.length).toBe(2);
  });

  it('AUT-3825: WHEN no mechanic works that day THEN no slot is listed and the window is unavailable, not off grid', async () => {
    const off = {
      id: 'mechanic-1',
      name: 'Off',
      is_active: true,
      role: 'MECHANIC',
      // A schedule without a single working day.
      workSchedules: [{ effective_from: new Date(0), site_id: null, days: [] }],
    };
    const { service } = build({ employees: [off] });
    const listed = await service.listSlots('tenant-1', 'site-1', {
      from: start(3).toISOString(),
      to: new Date(start(3).getTime() + DAY_MS).toISOString(),
      durationMinutes: 60,
    });
    expect(listed.slots).toEqual([]);
    await expect(
      service.resolveWindow('tenant-1', 'site-1', {
        startAt: start(3),
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('picks the first bay in sort order and no hold is written', async () => {
    const { service } = build();
    const window = await service.resolveWindow('tenant-1', 'site-1', {
      startAt: start(3),
      durationMinutes: 60,
    });
    expect(window.bayId).toBe('bay-a');
    expect(window.endAt.getTime() - window.startAt.getTime()).toBe(HOUR_MS);
  });

  it('moves to the next bay when the first is booked and answers 409 when all are', async () => {
    const at = start(3);
    const booked = (bayId: string) => ({
      id: `o-${bayId}`,
      order_number: 'WO-1',
      status: 'SCHEDULED',
      bay_id: bayId,
      mechanic_id: null,
      scheduled_start_at: at,
      scheduled_end_at: new Date(at.getTime() + HOUR_MS),
      vehicle: { id: 'v', make: 'm', model: 'm', year: 2020 },
    });
    const one = build({ orders: [booked('bay-a')] });
    expect(
      (
        await one.service.resolveWindow('tenant-1', 'site-1', {
          startAt: at,
          durationMinutes: 60,
        })
      ).bayId,
    ).toBe('bay-b');

    const all = build({ orders: [booked('bay-a'), booked('bay-b')] });
    await expect(
      all.service.resolveWindow('tenant-1', 'site-1', {
        startAt: at,
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_API_SLOT_UNAVAILABLE' },
    });
  });

  it.each([
    ['TOO_SOON', () => new Date(Date.now() + HOUR_MS)],
    ['TOO_FAR_AHEAD', () => start(120)],
    ['OFF_GRID', () => start(3, 15)],
    [
      'OUTSIDE_HOURS',
      () => new Date(`${start(3).toISOString().slice(0, 10)}T01:00:00.000Z`),
    ],
  ])('reports %s as one 422 reason', async (reason, at) => {
    const { service } = build();
    await expect(
      service.resolveWindow('tenant-1', 'site-1', {
        startAt: at(),
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({
      response: { code: 'PUBLIC_API_APPOINTMENT_INVALID', reason },
    });
  });

  it('rounds the type duration up to the site grid and refuses an inactive type', async () => {
    const found = build({ type: { default_duration_minutes: 45 } });
    expect(
      await found.service.resolveDurationMinutes('tenant-1', 'site-1', {
        appointmentTypeId: 'type-1',
      }),
    ).toBe(60);
    await expect(
      build().service.resolveDurationMinutes('tenant-1', 'site-1', {
        appointmentTypeId: 'type-1',
      }),
    ).rejects.toMatchObject({ response: { reason: 'TYPE_INACTIVE' } });
    await expect(
      build().service.resolveDurationMinutes('tenant-1', 'site-1', {}),
    ).rejects.toMatchObject({ response: { reason: 'DURATION_REQUIRED' } });
  });

  it('AUT-3440: WHEN work runs over the break THEN the window ends later by the break', async () => {
    const { service } = build({ lunchBreak: true });
    // 11:00 UTC is 12:00 or 13:00 in Vienna, so 4 hours earlier is in the morning in both DST states.
    const startAt = new Date(start(3).getTime() - 4 * HOUR_MS);

    const window = await service.resolveWindow('tenant-1', 'site-1', {
      startAt,
      durationMinutes: 300,
    });

    expect(window.endAt.getTime()).toBe(startAt.getTime() + 6 * HOUR_MS);
    expect(window.durationMinutes).toBe(300);
  });

  it('AUT-3440: WHEN the start lies in the break THEN it is outside the hours', async () => {
    const { service } = build({ lunchBreak: true });
    const startAt = start(3);
    const vienna = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Vienna',
        hour: '2-digit',
      }).format(startAt),
    );
    startAt.setTime(startAt.getTime() - (vienna - 12) * HOUR_MS);

    await expect(
      service.resolveWindow('tenant-1', 'site-1', {
        startAt,
        durationMinutes: 60,
      }),
    ).rejects.toMatchObject({ response: { reason: 'OUTSIDE_HOURS' } });
  });

  describe('online booking holds', () => {
    const at = start(3);
    const hold = {
      id: 'req-1',
      bay_id: 'bay-a',
      scheduled_start_at: at,
      scheduled_end_at: new Date(at.getTime() + HOUR_MS),
    };

    it('resolves the free bay when the first bay is held', async () => {
      const { service } = build({ holds: [hold] });
      const window = await service.resolveWindow('tenant-1', 'site-1', {
        startAt: at,
        durationMinutes: 60,
      });
      expect(window.bayId).toBe('bay-b');
    });

    it('does not list the held window on the held bay', async () => {
      const { service } = build({ holds: [hold] });
      const result = await service.listSlots('tenant-1', 'site-1', {
        from: new Date(at.getTime() - HOUR_MS).toISOString(),
        to: new Date(at.getTime() + 3 * HOUR_MS).toISOString(),
        durationMinutes: 60,
      });
      const atStart = result.slots.filter(
        (slot) => slot.startAt.getTime() === at.getTime(),
      );
      expect(atStart.map((slot) => slot.bayId)).toEqual(['bay-b']);
    });

    it('reports a fully held window as unavailable, not off grid', async () => {
      const { service } = build({
        holds: [hold, { ...hold, id: 'req-2', bay_id: 'bay-b' }],
      });
      await expect(
        service.resolveWindow('tenant-1', 'site-1', {
          startAt: at,
          durationMinutes: 60,
        }),
      ).rejects.toMatchObject({ status: 409 });
    });
  });
});
