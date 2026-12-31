import {
  ConflictException,
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { HrWorkScheduleReader } from './hr-work-schedule-reader.service.js';
import { HrWorkScheduleSeeder } from './hr-work-schedule-seeder.service.js';
import { HrWorkScheduleWriter } from './hr-work-schedule-writer.service.js';
import { HrWorkScheduleService } from './hr-work-schedule.service.js';
import { averageExpectedMinutesPerWorkday } from './hr-work-schedule.time.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

const scheduleDays = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
  weekday,
  isWorking: weekday <= 5,
  startTime: weekday <= 5 ? '07:30' : null,
  endTime: weekday <= 5 ? '17:00' : null,
  breakMinutes: 0,
}));

function createPayload(effectiveFrom = '2026-09-01') {
  return { effectiveFrom, siteId: 'site-1', days: scheduleDays };
}

// Midday UTC: 14:00 in Europe/Vienna, far from any midnight boundary.
const FROZEN_NOW = new Date('2026-06-15T12:00:00.000Z');
const PAST_DAYS = -120;
const FUTURE_DAYS = 120;

function shiftedDateOnly(days: number): string {
  const date = new Date(FROZEN_NOW.getTime());
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function createSchedule(id = 'schedule-1', effectiveFrom = '2026-01-01') {
  return {
    id,
    tenant_id: 'tenant-1',
    employee_id: 'employee-1',
    site_id: 'site-1',
    effective_from: new Date(`${effectiveFrom}T00:00:00.000Z`),
    days: scheduleDays.map((day, index) => ({
      id: `day-${index + 1}`,
      tenant_id: 'tenant-1',
      schedule_id: id,
      weekday: day.weekday,
      is_working: day.isWorking,
      start_time: day.startTime,
      end_time: day.endTime,
      break_minutes: day.breakMinutes,
    })),
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  };
}

describe('HrWorkScheduleService', () => {
  it('uses the 480-minute fallback when no opening hours exist', () => {
    const service = new HrWorkScheduleService(
      {} as never,
      {} as never,
      {} as never,
    );

    const days = service.mapOpeningHoursToScheduleDays([]);

    expect(days).toHaveLength(7);
    expect(days.every((day) => !day.is_working)).toBe(true);
    expect(averageExpectedMinutesPerWorkday(days)).toBe(480);
  });

  describe('REST API', () => {
    const prisma = {
      site: { findFirst: jest.fn() },
      employee: { findFirst: jest.fn() },
      employeeWorkSchedule: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        updateMany: jest.fn(),
      },
      employeeWorkScheduleDay: {
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      $transaction: jest.fn(),
    };
    const settingsService = {
      readSettings: jest.fn(),
    };
    const identityService = {
      assertOwnerAdmin: jest.fn(),
    };
    const tenantContext = {
      getTenantId: jest.fn(),
      getAuthenticatedUser: jest.fn(),
    };
    const siteContext = {
      listAuthorizedSiteIds: jest.fn(),
    };

    let service: HrWorkScheduleService;

    beforeEach(() => {
      jest.clearAllMocks();
      tenantContext.getTenantId.mockResolvedValue('tenant-1');
      tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'ADMIN' });
      siteContext.listAuthorizedSiteIds.mockResolvedValue(['site-1']);
      prisma.site.findFirst.mockResolvedValue({ id: 'site-1' });
      settingsService.readSettings.mockResolvedValue({
        timezone: 'Europe/Vienna',
      });
      service = new HrWorkScheduleService(
        new HrWorkScheduleReader(
          prisma as never,
          settingsService as never,
          tenantContext as never,
          allSitesScope() as never,
        ),
        new HrWorkScheduleWriter(
          prisma as never,
          identityService as never,
          tenantContext as never,
          siteContext as never,
          settingsService as never,
          { applyOnCreate: jest.fn(), preview: jest.fn() } as never,
          allSitesScope() as never,
        ),
        new HrWorkScheduleSeeder(siteContext as never),
      );
    });

    it('returns schedule history and resolves current by tenant-local date', async () => {
      jest.useFakeTimers().setSystemTime(FROZEN_NOW);
      try {
        const history = [
          createSchedule('schedule-1', shiftedDateOnly(PAST_DAYS)),
          createSchedule('schedule-2', shiftedDateOnly(FUTURE_DAYS)),
        ];
        prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
        prisma.employeeWorkSchedule.findMany.mockResolvedValue(history);

        const result = await service.findForEmployee('employee-1');

        expect(result.history).toHaveLength(2);
        expect(result.current?.id).toBe('schedule-1');
      } finally {
        jest.useRealTimers();
      }
    });

    it('switches to the later schedule once the frozen clock passes its effective date', async () => {
      jest.useFakeTimers().setSystemTime(FROZEN_NOW);
      try {
        const history = [
          createSchedule('schedule-1', shiftedDateOnly(PAST_DAYS)),
          createSchedule('schedule-2', shiftedDateOnly(FUTURE_DAYS)),
        ];
        prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
        prisma.employeeWorkSchedule.findMany.mockResolvedValue(history);

        const effectiveFrom = new Date(
          `${shiftedDateOnly(FUTURE_DAYS)}T00:00:00.000Z`,
        );
        jest.setSystemTime(new Date(effectiveFrom.getTime() + 36_000_000));

        const result = await service.findForEmployee('employee-1');

        expect(result.current?.id).toBe('schedule-2');
      } finally {
        jest.useRealTimers();
      }
    });

    it('rejects duplicate effective dates with ConflictException', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: 'site-1', is_active: true }]),
          employeeWorkSchedule: {
            findFirst: jest.fn().mockResolvedValue(undefined),
            create: jest.fn().mockRejectedValue({
              code: 'P2002',
            }),
          },
        }),
      );

      await expect(
        service.createForEmployee('employee-1', createPayload()),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('stores the selected site on an effective-dated mechanic schedule', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
      const create = jest.fn().mockResolvedValue(createSchedule());
      const lockSite = jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]);
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: lockSite,
          employeeWorkSchedule: {
            findFirst: jest.fn().mockResolvedValue(null),
            create,
          },
        }),
      );

      await service.createForEmployee('employee-1', {
        ...createPayload(),
      });

      expect(lockSite).toHaveBeenCalled();
      expect(prisma.site.findFirst).not.toHaveBeenCalled();
      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ site_id: 'site-1' }),
        }),
      );
    });

    it('rejects schedule assignments outside the caller authorized sites', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });

      await expect(
        service.createForEmployee('employee-1', {
          ...createPayload(),
          siteId: 'site-2',
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects corrections for a site outside the caller authorized sites', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(createSchedule());

      await expect(
        service.updateForEmployee('employee-1', 'schedule-1', {
          days: scheduleDays,
          siteId: 'site-2',
        }),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects schedule versions that are not later than the latest version', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: 'site-1', is_active: true }]),
          employeeWorkSchedule: {
            findFirst: jest.fn().mockResolvedValue({
              effective_from: new Date('2026-09-01T00:00:00.000Z'),
            }),
            create: jest.fn(),
          },
        }),
      );

      await expect(
        service.createForEmployee('employee-1', createPayload('2026-08-01')),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('updates weekday rows without changing effectiveFrom', async () => {
      const existing = createSchedule();
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(existing);
      const update = jest.fn().mockResolvedValue(existing);
      const findFirst = jest.fn().mockResolvedValue(existing);
      const lockSite = jest
        .fn()
        .mockResolvedValue([{ id: 'site-1', is_active: true }]);
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: lockSite,
          employeeWorkSchedule: {
            update,
            findFirst,
          },
          employeeWorkScheduleDay: {
            deleteMany: jest.fn(),
            createMany: jest.fn(),
          },
        }),
      );

      await service.updateForEmployee('employee-1', 'schedule-1', {
        days: scheduleDays,
        effectiveFrom: '2026-01-01',
        siteId: 'site-1',
      });

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id_id: {
              tenant_id: 'tenant-1',
              id: 'schedule-1',
            },
          },
          data: expect.not.objectContaining({
            effective_from: expect.anything(),
          }),
        }),
      );
      expect(lockSite).toHaveBeenCalled();
    });

    it('requires owner or admin for schedule writes', async () => {
      prisma.employee.findFirst.mockResolvedValue({ id: 'employee-1' });
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: 'site-1', is_active: true }]),
          employeeWorkSchedule: {
            findFirst: jest.fn().mockResolvedValue(undefined),
            create: jest.fn().mockResolvedValue(createSchedule()),
          },
        }),
      );

      await service.createForEmployee('employee-1', createPayload());
      expect(identityService.assertOwnerAdmin).toHaveBeenCalled();

      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(createSchedule());
      prisma.$transaction.mockImplementation(async (callback) =>
        callback({
          $queryRaw: jest
            .fn()
            .mockResolvedValue([{ id: 'site-1', is_active: true }]),
          employeeWorkSchedule: {
            update: jest.fn().mockResolvedValue(createSchedule()),
            findFirst: jest.fn().mockResolvedValue(createSchedule()),
          },
          employeeWorkScheduleDay: {
            deleteMany: jest.fn(),
            createMany: jest.fn(),
          },
        }),
      );

      await service.updateForEmployee('employee-1', 'schedule-1', {
        days: scheduleDays,
      });
      expect(identityService.assertOwnerAdmin).toHaveBeenCalledTimes(2);
    });

    it('allows schedule reads only for OWNER, ADMIN, and SALES', async () => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'TECH' });

      await expect(
        service.findForEmployee('employee-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
