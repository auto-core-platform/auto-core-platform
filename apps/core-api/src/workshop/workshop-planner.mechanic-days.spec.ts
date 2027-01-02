import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { LeaveDayPart, LeaveRequestStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { WorkshopCapacityService } from './workshop-capacity.service.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import {
  mockPrisma,
  mockTenantContext,
  resetWorkshopMocks,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';
// Monday 2027-01-11; the clock is fixed before it, so no day is "today".
const NOW = new Date('2027-01-04T06:00:00.000Z');
const DAY = '2027-01-11';
const NEXT_DAY = '2027-01-12';

const settings = {
  timezone: 'Europe/Vienna',
  slot_minutes: 30,
  openingHours: [1, 2, 3, 4, 5].map((weekday) => ({
    weekday,
    is_closed: false,
    open_time: '07:30',
    close_time: '17:00',
    break_start: null,
    break_end: null,
  })),
};

function mechanic(
  id: string,
  start: string,
  end: string,
  breakMinutes: number,
) {
  return {
    id,
    name: id,
    is_active: true,
    role: 'MECHANIC',
    plannable: true,
    workSchedules: [
      {
        effective_from: new Date('2026-01-01T00:00:00.000Z'),
        site_id: null,
        days: [1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          is_working: true,
          start_time: start,
          end_time: end,
          break_minutes: breakMinutes,
        })),
      },
    ],
  };
}

function order(id: string, mechanicId: string, from: string, to: string) {
  return {
    id,
    order_number: id,
    status: 'SCHEDULED',
    bay_id: 'bay-1',
    mechanic_id: mechanicId,
    scheduled_start_at: new Date(from),
    scheduled_end_at: new Date(to),
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2020, plate: null },
    customer: null,
    mechanic: { name: mechanicId },
    tasks: [],
  };
}

describe('planner mechanic days (AUT-4144)', () => {
  let planner: WorkshopPlannerService;
  let capacity: WorkshopCapacityService;

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toNotFake: ['nextTick', 'setImmediate'] });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopPlannerService,
        WorkshopCapacityService,
        {
          provide: PrismaService,
          useValue: {
            ...mockPrisma,
            domainEvent: { findMany: vi.fn().mockResolvedValue([]) },
          },
        },
        workshopTenantProvider,
        workshopSiteProvider,
        {
          provide: WorkshopSettingsService,
          useValue: {
            getSettingsForSite: vi.fn().mockResolvedValue(settings),
          },
        },
      ],
    }).compile();
    planner = module.get(WorkshopPlannerService);
    capacity = module.get(WorkshopCapacityService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    mockPrisma.bay.findMany.mockResolvedValue([
      {
        id: 'bay-1',
        name: 'Bay 1',
        kind: 'LIFT',
        sort_order: 0,
        is_active: true,
      },
    ]);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([]);
    mockPrisma.tyreSet.findMany.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.groupBy.mockResolvedValue([]);
    mockPrisma.tyreMeasurement.findMany.mockResolvedValue([]);
    // 07:30–16:30 minus 30 min break = 8.5 h; part time 08:00–12:00 = 4 h.
    mockPrisma.employee.findMany.mockResolvedValue([
      mechanic('full', '07:30', '16:30', 30),
      mechanic('part', '08:00', '12:00', 0),
    ]);
    mockPrisma.leaveRequest.findMany.mockResolvedValue([
      {
        id: 'leave-1',
        employee_id: 'part',
        start_on: new Date(`${NEXT_DAY}T00:00:00.000Z`),
        end_on: new Date(`${NEXT_DAY}T00:00:00.000Z`),
        day_part: LeaveDayPart.AFTERNOON,
        status: LeaveRequestStatus.BOOKED,
        employee: { id: 'part', name: 'part' },
      },
    ]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      // 3 h on Monday (09:00–12:00 local).
      order('o1', 'full', `${DAY}T08:00:00.000Z`, `${DAY}T11:00:00.000Z`),
      // Starts Monday 15:00, ends Tuesday 10:00 local: 2 h + 2.5 h.
      order('o2', 'part', `${DAY}T14:00:00.000Z`, `${NEXT_DAY}T09:00:00.000Z`),
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const plannerDays = (from: string, to: string, bayId?: string) =>
    planner.getPlanner({ from, to, bayId }).then((grid) => grid.mechanicDays);

  it('gives the same free minutes as the capacity grid, with break, part time, half day leave and multi-day orders', async () => {
    const days = await plannerDays(
      '2027-01-10T23:00:00.000Z',
      '2027-01-12T23:00:00.000Z',
    );
    const week = await capacity.getCapacityWeek({ weekStart: DAY });

    const expected = week.mechanics.flatMap((row) =>
      row.days
        .filter((day) => day.date === DAY || day.date === NEXT_DAY)
        .map((day) => ({
          mechanicId: row.id,
          date: day.date,
          freeMinutes: Math.round(day.freeHours * 60),
          orderCount: day.orders.length,
        })),
    );
    expect(days).toEqual(expected);
    expect(days).toContainEqual({
      mechanicId: 'full',
      date: DAY,
      freeMinutes: 330,
      orderCount: 1,
    });
    // Second day of the order that began the day before.
    expect(days).toContainEqual({
      mechanicId: 'part',
      date: NEXT_DAY,
      freeMinutes: 0,
      orderCount: 1,
    });
  });

  it('is not narrowed by the bay filter and returns only the dates asked for', async () => {
    const days = await plannerDays(
      '2027-01-10T23:00:00.000Z',
      '2027-01-11T23:00:00.000Z',
      'bay-1',
    );

    expect(days.map((day) => [day.mechanicId, day.date])).toEqual([
      ['full', DAY],
      ['part', DAY],
    ]);
  });

  it('covers both weeks of a range that crosses a Monday', async () => {
    const days = await plannerDays(
      '2027-01-16T23:00:00.000Z',
      '2027-01-18T23:00:00.000Z',
    );

    expect([...new Set(days.map((day) => day.date))]).toEqual([
      '2027-01-17',
      '2027-01-18',
    ]);
  });

  it('reads mechanics, leave and orders only within the tenant and site', async () => {
    await plannerDays('2027-01-10T23:00:00.000Z', '2027-01-11T23:00:00.000Z');

    for (const call of mockPrisma.employee.findMany.mock.calls) {
      expect(call[0].where.tenant_id).toBe(TENANT_ID);
    }
    for (const call of mockPrisma.leaveRequest.findMany.mock.calls) {
      expect(call[0].where.tenant_id).toBe(TENANT_ID);
    }
    for (const call of mockPrisma.workshopOrder.findMany.mock.calls) {
      expect(call[0].where.tenant_id).toBe(TENANT_ID);
      expect(call[0].where.site_id).toEqual(expect.any(String));
    }
  });

  it('is empty when the site has no mechanics', async () => {
    mockPrisma.employee.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);

    await expect(
      plannerDays('2027-01-10T23:00:00.000Z', '2027-01-11T23:00:00.000Z'),
    ).resolves.toEqual([]);
  });
});
