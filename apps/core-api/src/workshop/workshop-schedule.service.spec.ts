import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { EmployeeRole, WorkshopOrderStatus } from '@prisma/client';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import { WorkshopPlannerService } from './workshop-planner.service.js';
import { WorkshopSettingsService } from './workshop-settings.service.js';
import {
  mockPrisma,
  mockTenantContext,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopTenantProvider,
} from './workshop.spec.support.js';

const TENANT_ID = '00000000-0000-0000-0000-000000000001';

const settings = {
  id: 'ws-1',
  timezone: 'Europe/Vienna',
  slot_minutes: 30,
  holiday_country_iso: 'AT',
  holiday_subdivision_code: null,
  openingHours: [
    { weekday: 5, is_closed: false, open_time: '07:30', close_time: '17:00' },
  ],
};

describe('WorkshopScheduleService', () => {
  let service: WorkshopScheduleService;
  const settingsService = {
    getSettingsForSite: vi.fn(),
  };
  const plannerService = {
    effectiveHours: vi.fn().mockReturnValue({
      isClosed: false,
      openTime: '07:30',
      closeTime: '17:00',
    }),
  };

  // Fixed clock: only Date is faked, so the "past start" rule is time-stable.
  const NOW = new Date('2026-08-21T07:00:00.000Z');

  beforeEach(async () => {
    vi.useFakeTimers({
      now: NOW,
      toNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
      ],
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkshopScheduleService,
        workshopPrismaProvider,
        workshopSiteProvider,
        workshopTenantProvider,
        { provide: WorkshopSettingsService, useValue: settingsService },
        { provide: WorkshopPlannerService, useValue: plannerService },
      ],
    }).compile();

    service = module.get(WorkshopScheduleService);
    resetWorkshopMocks();
    mockTenantContext.getTenantId.mockResolvedValue(TENANT_ID);
    settingsService.getSettingsForSite.mockResolvedValue(settings);
    mockPrisma.bay.findFirst.mockResolvedValue({
      id: 'bay-1',
      is_active: true,
    });
    mockPrisma.bay.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
    mockPrisma.workshopHoliday.findMany.mockResolvedValue([]);
    mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('booking window errors (AUT-2477)', () => {
    const base = {
      status: WorkshopOrderStatus.SCHEDULED,
      vehicleId: 'v-1',
      bayId: 'bay-1',
    };

    it('reports an unparsable start on scheduledStartAt only, never on the end', async () => {
      const err = await service
        .assertCanBook({
          ...base,
          scheduledStartAt: 'morgen',
          scheduledEndAt: '2026-12-20T10:00:00.000Z',
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'VALIDATION_FAILED',
        field_issues: [{ field: 'scheduledStartAt', code: 'invalid_date' }],
      });
    });

    it('reports end <= start as WORKSHOP_SCHEDULE_END_BEFORE_START', async () => {
      const start = new Date(NOW.getTime() + 3600_000).toISOString();
      const err = await service
        .assertCanBook({
          ...base,
          scheduledStartAt: start,
          scheduledEndAt: start,
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_SCHEDULE_END_BEFORE_START',
      });
    });
  });

  const base = {
    status: WorkshopOrderStatus.SCHEDULED,
    vehicleId: 'v-1',
    bayId: 'bay-1',
  };

  describe('plausible window (AUT-2514)', () => {
    const day = 86_400_000;

    it('rejects year 9999 with WORKSHOP_DATE_OUT_OF_RANGE', async () => {
      const err = await service
        .assertCanBook({
          ...base,
          scheduledStartAt: '9999-12-21T08:00:00.000Z',
          scheduledEndAt: '9999-12-21T10:00:00.000Z',
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_DATE_OUT_OF_RANGE',
      });
    });

    it('rejects a window of 400 days with WORKSHOP_DURATION_TOO_LONG', async () => {
      const start = new Date(NOW.getTime() + day);
      const err = await service
        .assertCanBook({
          ...base,
          scheduledStartAt: start.toISOString(),
          scheduledEndAt: new Date(start.getTime() + 400 * day).toISOString(),
        })
        .catch((e: unknown) => e);
      expect((err as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_DURATION_TOO_LONG',
      });
    });
  });

  describe('zone-less input (AUT-2514)', () => {
    it('reads a plain date as midnight Vienna', async () => {
      const booked = await service.assertCanBook({
        ...base,
        scheduledStartAt: '2026-12-21',
        scheduledEndAt: '2026-12-22',
      });
      expect(booked.start.toISOString()).toBe('2026-12-20T23:00:00.000Z');
      expect(booked.end.toISOString()).toBe('2026-12-21T23:00:00.000Z');
    });

    it('reads a date-time without zone as Vienna wall-clock time', async () => {
      const booked = await service.assertCanBook({
        ...base,
        scheduledStartAt: '2026-12-21T08:00:00',
        scheduledEndAt: '2026-12-21T10:00:00',
      });
      expect(booked.start.toISOString()).toBe('2026-12-21T07:00:00.000Z');
    });
    it('saves a booking on a closed Sunday', async () => {
      const booked = await service.assertCanBook({
        ...base,
        scheduledStartAt: '2026-12-20T08:00:00',
        scheduledEndAt: '2026-12-20T10:00:00',
      });
      expect(booked.start.toISOString()).toBe('2026-12-20T07:00:00.000Z');
    });

    it('saves a booking at 02:00–03:00 Vienna time', async () => {
      const booked = await service.assertCanBook({
        ...base,
        scheduledStartAt: '2026-12-22T02:00:00',
        scheduledEndAt: '2026-12-22T03:00:00',
      });
      expect(booked.start.toISOString()).toBe('2026-12-22T01:00:00.000Z');
      expect(booked.end.toISOString()).toBe('2026-12-22T02:00:00.000Z');
    });
  });

  describe('start in the past (AUT-2062)', () => {
    const create = (
      start: string,
      extra: { allowPastStart?: boolean } = {},
    ) => ({
      status: WorkshopOrderStatus.SCHEDULED,
      vehicleId: 'v-1',
      bayId: 'bay-1',
      scheduledStartAt: start,
      scheduledEndAt: new Date(Date.parse(start) + 3600_000).toISOString(),
      ...extra,
    });

    it('rejects a create whose start is a week in the past with SCHEDULE_START_IN_PAST', async () => {
      const weekAgo = new Date(NOW.getTime() - 7 * 86_400_000).toISOString();
      const err = await service
        .assertCanBook(create(weekAgo))
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnprocessableEntityException);
      expect((err as UnprocessableEntityException).getResponse()).toMatchObject(
        { code: 'SCHEDULE_START_IN_PAST' },
      );
      expect(mockPrisma.bay.updateMany).not.toHaveBeenCalled();
    });

    it('accepts a start within the tolerance of now', async () => {
      const justNow = new Date(NOW.getTime() - 10 * 60_000).toISOString();
      await expect(service.assertCanBook(create(justNow))).resolves.toEqual(
        expect.objectContaining({ bayId: 'bay-1' }),
      );
    });

    it('rejects a start just beyond the tolerance', async () => {
      const tooOld = new Date(NOW.getTime() - 16 * 60_000).toISOString();
      await expect(
        service.assertCanBook(create(tooOld)),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('accepts a past start with the explicit allowPastStart flag', async () => {
      const weekAgo = new Date(NOW.getTime() - 7 * 86_400_000).toISOString();
      await expect(
        service.assertCanBook(create(weekAgo, { allowPastStart: true })),
      ).resolves.toEqual(expect.objectContaining({ bayId: 'bay-1' }));
    });

    const existing = {
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date(NOW.getTime() + 7 * 3600_000),
      scheduled_end_at: new Date(NOW.getTime() + 9 * 3600_000),
      status: WorkshopOrderStatus.SCHEDULED,
    };

    it('rejects rescheduling a booking into the past', async () => {
      const weekAgo = NOW.getTime() - 7 * 86_400_000;
      await expect(
        service.rescheduleOrder('order-1', existing, {
          scheduledStartAt: new Date(weekAgo).toISOString(),
          scheduledEndAt: new Date(weekAgo + 7200_000).toISOString(),
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('allows rescheduling into the past with allowPastStart', async () => {
      const weekAgo = NOW.getTime() - 7 * 86_400_000;
      await expect(
        service.rescheduleOrder('order-1', existing, {
          scheduledStartAt: new Date(weekAgo).toISOString(),
          scheduledEndAt: new Date(weekAgo + 7200_000).toISOString(),
          allowPastStart: true,
        }),
      ).resolves.toEqual(expect.objectContaining({ bayId: 'bay-1' }));
    });

    it('does not block a bay change when the start stays unchanged (already past)', async () => {
      const pastStart = new Date(NOW.getTime() - 3 * 86_400_000);
      await expect(
        service.rescheduleOrder(
          'order-1',
          {
            ...existing,
            scheduled_start_at: pastStart,
            scheduled_end_at: new Date(pastStart.getTime() + 7200_000),
            status: WorkshopOrderStatus.INTAKE,
          },
          { bayId: 'bay-1', mechanicId: null },
        ),
      ).resolves.toEqual(expect.objectContaining({ start: pastStart }));
    });
  });

  it('rejects SCHEDULED create without bay and window', async () => {
    await expect(
      service.assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('allows a free bay window', async () => {
    await expect(
      service.assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      }),
    ).resolves.toEqual({
      bayId: 'bay-1',
      mechanicId: null,
      start: new Date('2026-08-21T08:00:00.000Z'),
      end: new Date('2026-08-21T09:00:00.000Z'),
    });
  });

  it('locks the bay row before reading occupancy', async () => {
    await service.assertCanBook({
      status: WorkshopOrderStatus.SCHEDULED,
      vehicleId: 'v-1',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    });

    expect(mockPrisma.bay.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'bay-1',
        tenant_id: TENANT_ID,
        site_id: 'site-1',
        is_active: true,
      },
      data: { updatedAt: expect.any(Date) },
    });
    expect(mockPrisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ site_id: 'site-1' }),
      }),
    );
    expect(mockPrisma.bay.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      mockPrisma.workshopOrder.findMany.mock.invocationCallOrder[0],
    );
  });

  it('throws 409 when the same bay already has an overlapping booking', async () => {
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-existing',
        order_number: 'WO-2026-0007',
        status: WorkshopOrderStatus.SCHEDULED,
        scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
        scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
      },
    ]);

    await expect(
      service.assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('AUT-2065: names the blocking order and its window with WORKSHOP_BAY_OCCUPIED', async () => {
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-existing',
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.SCHEDULED,
        scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
        scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
      },
    ]);

    const error = await service
      .assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'WORKSHOP_BAY_OCCUPIED',
      orderNumber: 'WO-2026-0001',
      startAt: '2026-08-21T08:30:00.000Z',
      endAt: '2026-08-21T09:30:00.000Z',
    });
  });

  it('AUT-2409: an overdue running order still holds its bay today', async () => {
    mockPrisma.workshopOrder.findMany.mockResolvedValue([
      {
        id: 'wo-overdue',
        order_number: 'WO-2026-0053',
        status: WorkshopOrderStatus.IN_PROGRESS,
        scheduled_start_at: new Date('2026-08-20T07:00:00.000Z'),
        scheduled_end_at: new Date('2026-08-20T09:00:00.000Z'),
      },
    ]);

    const error = await service
      .assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'WORKSHOP_BAY_OCCUPIED',
      orderNumber: 'WO-2026-0053',
    });
  });

  it('rejects an inactive mechanic', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(null);

    await expect(
      service.assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        mechanicId: 'mech-1',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts an active mechanic', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'mech-1',
      role: EmployeeRole.MECHANIC,
      is_active: true,
      workSchedules: [],
    });

    const booked = await service.assertCanBook({
      status: WorkshopOrderStatus.SCHEDULED,
      vehicleId: 'v-1',
      bayId: 'bay-1',
      mechanicId: 'mech-1',
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    });

    expect(booked.mechanicId).toBe('mech-1');
  });

  it('rejects a mechanic assigned to another site with 422 MECHANIC_NOT_AT_SITE (S33)', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'mech-other-site',
      role: EmployeeRole.MECHANIC,
      is_active: true,
      workSchedules: [{ site_id: 'site-other' }],
    });

    await expect(
      service.assertCanBook({
        status: WorkshopOrderStatus.SCHEDULED,
        vehicleId: 'v-1',
        bayId: 'bay-1',
        mechanicId: 'mech-other-site',
        scheduledStartAt: '2026-08-21T08:00:00.000Z',
        scheduledEndAt: '2026-08-21T09:00:00.000Z',
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE' },
    });
  });

  it('moves an order whose mechanic meanwhile works at another site, but takes no other such mechanic (AUT-4924)', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'mech-moved',
      role: EmployeeRole.MECHANIC,
      is_active: true,
      workSchedules: [{ site_id: 'site-other' }],
    });
    const existing = {
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: 'mech-moved',
      scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
      status: WorkshopOrderStatus.SCHEDULED,
    };
    const window = {
      scheduledStartAt: '2026-08-21T10:00:00.000Z',
      scheduledEndAt: '2026-08-21T11:00:00.000Z',
    };

    await expect(
      service.rescheduleOrder('order-1', existing, window),
    ).resolves.toMatchObject({ mechanicId: 'mech-moved' });
    await expect(
      service.rescheduleOrder('order-1', existing, {
        ...window,
        mechanicId: 'mech-other-site',
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_BOARD_MECHANIC_NOT_AT_SITE' },
    });
  });

  it('reschedules an existing booking to a free window', async () => {
    const booked = await service.rescheduleOrder(
      'order-1',
      {
        vehicle_id: 'v-1',
        bay_id: 'bay-1',
        mechanic_id: null,
        scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
        scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
        status: WorkshopOrderStatus.SCHEDULED,
      },
      {
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T10:00:00.000Z',
        scheduledEndAt: '2026-08-21T11:00:00.000Z',
      },
    );

    expect(booked.start).toEqual(new Date('2026-08-21T10:00:00.000Z'));
    expect(booked.end).toEqual(new Date('2026-08-21T11:00:00.000Z'));
  });

  describe('rescheduleOrder for IN_PROGRESS orders (AUT-2073)', () => {
    const running = {
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
      status: WorkshopOrderStatus.IN_PROGRESS,
    };

    it('extends the end of a running order into free time', async () => {
      const booked = await service.rescheduleOrder('order-1', running, {
        scheduledEndAt: '2026-08-21T11:00:00.000Z',
      });

      expect(booked.start).toEqual(running.scheduled_start_at);
      expect(booked.end).toEqual(new Date('2026-08-21T11:00:00.000Z'));
    });

    it('rejects an extension that overlaps a following booking on the bay (409)', async () => {
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        {
          id: 'wo-next',
          order_number: 'WO-2026-0012',
          status: WorkshopOrderStatus.SCHEDULED,
          scheduled_start_at: new Date('2026-08-21T10:00:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T11:00:00.000Z'),
        },
      ]);

      await expect(
        service.rescheduleOrder('order-1', running, {
          scheduledEndAt: '2026-08-21T10:30:00.000Z',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it.each([
      ['an earlier end', { scheduledEndAt: '2026-08-21T08:30:00.000Z' }],
      ['no end', {}],
      [
        'a moved start',
        {
          scheduledStartAt: '2026-08-21T07:00:00.000Z',
          scheduledEndAt: '2026-08-21T11:00:00.000Z',
        },
      ],
      [
        'another bay',
        { bayId: 'bay-2', scheduledEndAt: '2026-08-21T11:00:00.000Z' },
      ],
      [
        'another mechanic',
        { mechanicId: 'm-9', scheduledEndAt: '2026-08-21T11:00:00.000Z' },
      ],
    ])('rejects %s for a running order', async (_label, dto) => {
      await expect(
        service.rescheduleOrder('order-1', running, dto),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('still rejects schedule changes for completed orders', async () => {
      await expect(
        service.rescheduleOrder(
          'order-1',
          { ...running, status: WorkshopOrderStatus.COMPLETED },
          { scheduledEndAt: '2026-08-21T11:00:00.000Z' },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  it('forwards transaction client through rescheduleOrder to assertCanBook', async () => {
    const txBayUpdateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      bay: { updateMany: txBayUpdateMany },
      employee: { findFirst: vi.fn().mockResolvedValue(null) },
      workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
      workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
      workshopBookingRequest: { findMany: vi.fn().mockResolvedValue([]) },
    };

    mockPrisma.bay.updateMany.mockClear();

    await service.rescheduleOrder(
      'order-1',
      {
        vehicle_id: 'v-1',
        bay_id: 'bay-1',
        mechanic_id: null,
        scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
        scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
        status: WorkshopOrderStatus.SCHEDULED,
      },
      {
        scheduledStartAt: '2026-08-21T10:00:00.000Z',
        scheduledEndAt: '2026-08-21T11:00:00.000Z',
      },
      tx as never,
    );

    expect(mockPrisma.bay.updateMany).not.toHaveBeenCalled();
    expect(txBayUpdateMany).toHaveBeenCalled();
  });

  describe('closed days on reschedule (AUT-2061)', () => {
    const existing = {
      vehicle_id: 'v-1',
      bay_id: 'bay-1',
      mechanic_id: null,
      scheduled_start_at: new Date('2026-12-07T09:00:00.000Z'),
      scheduled_end_at: new Date('2026-12-07T12:00:00.000Z'),
      status: WorkshopOrderStatus.SCHEDULED,
    };

    it('rejects a window on a closed day with WORKSHOP_SCHEDULE_DAY_CLOSED', async () => {
      plannerService.effectiveHours.mockImplementation((date: string) =>
        date === '2026-12-13'
          ? { isClosed: true, openTime: null, closeTime: null }
          : { isClosed: false, openTime: '07:30', closeTime: '17:00' },
      );
      const error = await service
        .rescheduleOrder('order-1', existing, {
          scheduledStartAt: '2026-12-12T23:00:00.000Z',
          scheduledEndAt: '2026-12-13T02:00:00.000Z',
        })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(UnprocessableEntityException);
      expect((error as UnprocessableEntityException).getResponse()).toEqual(
        expect.objectContaining({
          code: 'WORKSHOP_SCHEDULE_DAY_CLOSED',
          date: '2026-12-13',
        }),
      );
      expect(plannerService.effectiveHours).toHaveBeenLastCalledWith(
        '2026-12-13',
        [],
        settings.openingHours,
      );
      expect(mockPrisma.workshopHoliday.findMany).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID, site_id: expect.any(String) },
      });
    });

    it('keeps invalid dates a 400, not a closed-day check or 500', async () => {
      plannerService.effectiveHours.mockClear();
      await expect(
        service.rescheduleOrder('order-1', existing, {
          scheduledStartAt: 'foo',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        service.rescheduleOrder('order-1', existing, {
          scheduledStartAt: '2026-12-13T10:00:00.000Z',
          scheduledEndAt: '2026-12-13T09:00:00.000Z',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(plannerService.effectiveHours).not.toHaveBeenCalled();
    });

    it('does not check the day when the window is unchanged', async () => {
      plannerService.effectiveHours.mockClear();
      await service.rescheduleOrder('order-1', existing, { bayId: 'bay-1' });
      expect(plannerService.effectiveHours).toHaveBeenCalledTimes(1);
    });
  });

  describe('online booking holds (ADR-0041 §6.1)', () => {
    const window = {
      status: WorkshopOrderStatus.SCHEDULED,
      vehicleId: 'v-1',
      bayId: 'bay-1',
      scheduledStartAt: '2026-08-21T08:00:00.000Z',
      scheduledEndAt: '2026-08-21T09:00:00.000Z',
    };

    it('treats a verified, unexpired hold on the bay as occupied for staff bookings', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([
        {
          id: 'req-1',
          customer_name: 'Klaus Kombi',
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
        },
      ]);

      const error: unknown = await service
        .assertCanBook(window)
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST',
        bookingRequestId: 'req-1',
        customerName: 'Klaus Kombi',
        startAt: '2026-08-21T08:30:00.000Z',
        endAt: '2026-08-21T09:30:00.000Z',
      });
      const where = mockPrisma.workshopBookingRequest.findMany.mock.calls[0][0]
        .where as Record<string, unknown>;
      expect(where).toMatchObject({
        status: 'HELD',
        bay_id: 'bay-1',
        hold_expires_at: { gt: expect.any(Date) },
      });
    });

    const heldRow = {
      id: 'req-1',
      customer_name: 'Klaus Kombi',
      bay_id: 'bay-1',
      scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
    };

    it('names the requester and the request for SALES', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([heldRow]);
      mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
        userId: 'u-1',
        tenantId: TENANT_ID,
        role: 'SALES',
      });

      const error: unknown = await service
        .assertCanBook(window)
        .catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST',
        bookingRequestId: 'req-1',
        customerName: 'Klaus Kombi',
      });
    });

    it('sends neither name nor request id to DEMO, only the held window', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([heldRow]);
      mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
        userId: 'u-2',
        tenantId: TENANT_ID,
        role: 'DEMO',
      });

      const error: unknown = await service
        .assertCanBook(window)
        .catch((e: unknown) => e);

      const body = (error as ConflictException).getResponse();
      expect(body).toMatchObject({
        code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST_NO_DETAILS',
        startAt: '2026-08-21T08:30:00.000Z',
        endAt: '2026-08-21T09:30:00.000Z',
      });
      expect(body).not.toHaveProperty('customerName');
      expect(body).not.toHaveProperty('bookingRequestId');
    });

    it('assertBayHoldable locks the bay with the explicit site and checks holds', async () => {
      const tx = {
        bay: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
        workshopOrder: { findMany: vi.fn().mockResolvedValue([]) },
        workshopHoliday: { findMany: vi.fn().mockResolvedValue([]) },
        workshopBookingRequest: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'req-1',
              bay_id: 'bay-1',
              scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
              scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
            },
          ]),
        },
      };

      await expect(
        service.assertBayHoldable(
          {
            tenantId: TENANT_ID,
            siteId: 'site-x',
            bayId: 'bay-1',
            start: new Date('2026-08-21T08:00:00.000Z'),
            end: new Date('2026-08-21T09:00:00.000Z'),
          },
          tx as never,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.bay.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            site_id: 'site-x',
            id: 'bay-1',
          }),
        }),
      );
    });
  });

  describe('IN_PROGRESS order without a bay (AUT-2521)', () => {
    const noBay = {
      vehicle_id: 'v-1',
      bay_id: null,
      mechanic_id: null,
      scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:00:00.000Z'),
      status: WorkshopOrderStatus.IN_PROGRESS,
    };

    it('sets a bay and keeps the window', async () => {
      const booked = await service.rescheduleOrder('order-1', noBay, {
        bayId: 'bay-1',
      });

      expect(booked).toMatchObject({
        bayId: 'bay-1',
        start: noBay.scheduled_start_at,
        end: noBay.scheduled_end_at,
      });
    });

    it('checks the new bay for conflicts (409)', async () => {
      mockPrisma.workshopOrder.findMany.mockResolvedValue([
        {
          id: 'wo-other',
          order_number: 'WO-2026-0012',
          status: WorkshopOrderStatus.SCHEDULED,
          scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
        },
      ]);

      await expect(
        service.rescheduleOrder('order-1', noBay, { bayId: 'bay-1' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it.each([
      [
        'a moved start',
        { bayId: 'bay-1', scheduledStartAt: '2026-08-21T07:00:00.000Z' },
      ],
      ['a mechanic change', { bayId: 'bay-1', mechanicId: 'm-9' }],
      [
        'an earlier end',
        { bayId: 'bay-1', scheduledEndAt: '2026-08-21T08:30:00.000Z' },
      ],
    ])(
      'rejects %s with WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED',
      async (_label, dto) => {
        const error: unknown = await service
          .rescheduleOrder('order-1', noBay, dto)
          .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED',
        });
      },
    );

    it('sets bay and window together when the running order has no slot at all', async () => {
      const slotless = {
        ...noBay,
        scheduled_start_at: null,
        scheduled_end_at: null,
      };

      const booked = await service.rescheduleOrder('order-1', slotless, {
        bayId: 'bay-1',
        scheduledStartAt: '2026-08-21T09:00:00.000Z',
        scheduledEndAt: '2026-08-21T10:00:00.000Z',
      });

      expect(booked).toMatchObject({
        bayId: 'bay-1',
        start: new Date('2026-08-21T09:00:00.000Z'),
        end: new Date('2026-08-21T10:00:00.000Z'),
      });
    });

    it('answers a changed bay of a running order with the locked code', async () => {
      const error: unknown = await service
        .rescheduleOrder(
          'order-1',
          { ...noBay, bay_id: 'bay-1' },
          { bayId: 'bay-2' },
        )
        .catch((e: unknown) => e);

      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_SCHEDULE_IN_PROGRESS_LOCKED',
      });
    });
  });

  describe('assertBayFreeForOrder (AUT-2511)', () => {
    const tx = mockPrisma as never;
    const ownWindow = {
      scheduled_start_at: new Date('2026-08-21T08:00:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T10:00:00.000Z'),
    };
    const other = {
      id: 'wo-other',
      order_number: 'WO-2026-0074',
      status: WorkshopOrderStatus.SCHEDULED,
      scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
      scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
    };
    const run = () =>
      service.assertBayFreeForOrder({ tx, orderId: 'order-1', bayId: 'bay-1' });

    beforeEach(() => {
      mockPrisma.workshopOrder.findFirst.mockResolvedValue(ownWindow);
    });

    it('accepts a free bay and locks the bay row', async () => {
      await expect(run()).resolves.toEqual({ nextBookedAt: null });
      expect(mockPrisma.bay.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'bay-1' }),
        }),
      );
    });

    it('rejects an overlapping order with WORKSHOP_BAY_OCCUPIED and ignores the order itself', async () => {
      mockPrisma.workshopOrder.findMany.mockResolvedValue([other]);

      const error: unknown = await run().catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_BAY_OCCUPIED',
        orderNumber: 'WO-2026-0074',
      });
      expect(
        mockPrisma.workshopOrder.findMany.mock.calls[0][0].where,
      ).toMatchObject({
        id: { not: 'order-1' },
      });
    });

    it('rejects a verified online hold with WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST', async () => {
      mockPrisma.workshopBookingRequest.findMany.mockResolvedValue([
        {
          id: 'req-1',
          customer_name: 'Klaus Kombi',
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-08-21T07:00:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T08:30:00.000Z'),
        },
      ]);

      const error: unknown = await run().catch((e: unknown) => e);

      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'WORKSHOP_BAY_HELD_BY_ONLINE_REQUEST',
      });
    });

    it('answers the same conflict as the order update path (same function)', async () => {
      mockPrisma.workshopOrder.findMany.mockResolvedValue([other]);
      const assign: unknown = await run().catch((e: unknown) => e);
      const update: unknown = await service
        .rescheduleOrder(
          'order-1',
          {
            vehicle_id: 'v-1',
            bay_id: null,
            mechanic_id: null,
            status: WorkshopOrderStatus.SCHEDULED,
            ...ownWindow,
          },
          { bayId: 'bay-1' },
        )
        .catch((e: unknown) => e);

      expect((assign as ConflictException).getResponse()).toEqual(
        (update as ConflictException).getResponse(),
      );
    });

    describe('order without a window (AUT-3749)', () => {
      // NOW is 09:00 in Vienna; the other appointment runs 14:00-16:00.
      const afternoon = {
        ...other,
        scheduled_start_at: new Date('2026-08-21T12:00:00.000Z'),
        scheduled_end_at: new Date('2026-08-21T14:00:00.000Z'),
      };
      const onTheBay = {
        ...other,
        status: WorkshopOrderStatus.IN_PROGRESS,
        scheduled_start_at: null,
        scheduled_end_at: null,
      };
      const unscheduled = (hours: number | null) =>
        mockPrisma.workshopOrder.findFirst.mockResolvedValue({
          scheduled_start_at: null,
          scheduled_end_at: null,
          tasks:
            hours === null
              ? []
              : [{ line_items: [{ type: 'LABOR', quantity: hours }] }],
        });

      beforeEach(() => {
        mockPrisma.workshopOrder.findMany.mockResolvedValue([afternoon]);
      });

      it('accepts 1 h of planned labor before a 14:00 appointment and reports it', async () => {
        unscheduled(1);

        await expect(run()).resolves.toEqual({
          nextBookedAt: afternoon.scheduled_start_at,
        });
      });

      it('rejects 6 h of planned labor with the time of the other appointment', async () => {
        unscheduled(6);

        const error: unknown = await run().catch((e: unknown) => e);

        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'WORKSHOP_BAY_OCCUPIED',
          startAt: '2026-08-21T12:00:00.000Z',
          endAt: '2026-08-21T14:00:00.000Z',
        });
      });

      it('assigns without planned labor time and reports the next appointment', async () => {
        unscheduled(null);

        await expect(run()).resolves.toEqual({
          nextBookedAt: afternoon.scheduled_start_at,
        });
      });

      it('reports a later online hold as the next booking', async () => {
        unscheduled(null);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([]);
        const hold = {
          id: 'req-1',
          customer_name: 'Klaus Kombi',
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-08-21T11:00:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T12:00:00.000Z'),
        };
        mockPrisma.workshopBookingRequest.findMany
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([hold]);

        await expect(run()).resolves.toEqual({
          nextBookedAt: hold.scheduled_start_at,
        });
      });

      it('reports no next booking on a free bay', async () => {
        unscheduled(1);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([]);

        await expect(run()).resolves.toEqual({ nextBookedAt: null });
      });

      it.each([WorkshopOrderStatus.IN_PROGRESS, WorkshopOrderStatus.INTAKE])(
        'blocks for a car (%s) already on the bay before its 14:00 slot',
        async (status) => {
          unscheduled(null);
          mockPrisma.workshopOrder.findMany.mockResolvedValue([
            { ...afternoon, status },
          ]);

          const error: unknown = await run().catch((e: unknown) => e);

          expect((error as ConflictException).getResponse()).toMatchObject({
            code: 'WORKSHOP_BAY_OCCUPIED',
            startAt: NOW.toISOString(),
            endAt: '2026-08-21T14:00:00.000Z',
          });
        },
      );

      // An order moved to the next day, 14:00-16:00.
      const tomorrow = {
        ...afternoon,
        scheduled_start_at: new Date('2026-08-22T12:00:00.000Z'),
        scheduled_end_at: new Date('2026-08-22T14:00:00.000Z'),
      };

      it('leaves the bay free today for an intake planned for tomorrow', async () => {
        unscheduled(1);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([
          { ...tomorrow, status: WorkshopOrderStatus.INTAKE },
        ]);

        await expect(run()).resolves.toEqual({ nextBookedAt: null });
      });

      it('keeps work in progress blocking although it is planned for tomorrow', async () => {
        unscheduled(1);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([
          { ...tomorrow, status: WorkshopOrderStatus.IN_PROGRESS },
        ]);

        await expect(run()).rejects.toBeInstanceOf(ConflictException);
      });

      it('keeps an overdue car blocking the bay', async () => {
        unscheduled(null);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([
          {
            ...onTheBay,
            scheduled_start_at: new Date('2026-08-20T07:00:00.000Z'),
            scheduled_end_at: new Date('2026-08-20T09:00:00.000Z'),
          },
        ]);

        await expect(run()).rejects.toBeInstanceOf(ConflictException);
      });

      it.each([
        ['during opening hours', '2026-08-21T07:00:00.000Z'],
        ['before opening', '2026-08-21T04:00:00.000Z'],
        ['after closing', '2026-08-21T18:00:00.000Z'],
      ])('keeps a car standing on the bay blocking it %s', async (_l, now) => {
        vi.setSystemTime(new Date(now));
        unscheduled(null);
        mockPrisma.workshopOrder.findMany.mockResolvedValue([onTheBay]);

        await expect(run()).rejects.toBeInstanceOf(ConflictException);
      });

      it('counts only open tasks and labor lines, scoped to the tenant', async () => {
        unscheduled(1);

        await run();

        expect(mockPrisma.workshopOrder.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: TENANT_ID }),
            select: expect.objectContaining({
              tasks: {
                where: { tenant_id: TENANT_ID, status: { not: 'DONE' } },
                select: {
                  line_items: {
                    where: { tenant_id: TENANT_ID, type: 'LABOR' },
                    select: {
                      type: true,
                      quantity: true,
                      is_fixed_price: true,
                      standard_aw: true,
                    },
                  },
                },
              },
            }),
          }),
        );
      });
    });

    it('answers 404 for a bay of another site', async () => {
      mockPrisma.bay.updateMany.mockResolvedValue({ count: 0 });

      await expect(run()).rejects.toThrow('Bay bay-1 not found');
    });
  });
});
