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
    getSettingsForSite: jest.fn(),
  };
  const plannerService = {
    effectiveHours: jest.fn().mockReturnValue({
      isClosed: false,
      openTime: '07:30',
      closeTime: '17:00',
    }),
  };

  beforeEach(async () => {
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

  it('forwards transaction client through rescheduleOrder to assertCanBook', async () => {
    const txBayUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      bay: { updateMany: txBayUpdateMany },
      employee: { findFirst: jest.fn().mockResolvedValue(null) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
      workshopBookingRequest: { findMany: jest.fn().mockResolvedValue([]) },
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
          bay_id: 'bay-1',
          scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
          scheduled_end_at: new Date('2026-08-21T09:30:00.000Z'),
        },
      ]);

      await expect(service.assertCanBook(window)).rejects.toBeInstanceOf(
        ConflictException,
      );
      const where = mockPrisma.workshopBookingRequest.findMany.mock.calls[0][0]
        .where as Record<string, unknown>;
      expect(where).toMatchObject({
        status: 'HELD',
        bay_id: 'bay-1',
        hold_expires_at: { gt: expect.any(Date) },
      });
    });

    it('assertBayHoldable locks the bay with the explicit site and checks holds', async () => {
      const tx = {
        bay: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
        workshopHoliday: { findMany: jest.fn().mockResolvedValue([]) },
        workshopBookingRequest: {
          findMany: jest.fn().mockResolvedValue([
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
});
