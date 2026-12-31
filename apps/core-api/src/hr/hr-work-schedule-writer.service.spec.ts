import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { HrWorkScheduleWriter } from './hr-work-schedule-writer.service.js';
import { createSchedule, createWeek } from './hr-work-schedule.spec.support.js';

function createTransactionClient() {
  return {
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'site-1', is_active: true }]),
    employeeWorkSchedule: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest
        .fn()
        .mockResolvedValue(createSchedule('schedule-2', '2026-09-01')),
      update: jest.fn().mockResolvedValue(createSchedule()),
    },
    employeeWorkScheduleDay: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
  };
}

function createPayload(overrides: Record<string, unknown> = {}) {
  return {
    effectiveFrom: '2026-09-01',
    siteId: 'site-1',
    days: createWeek(),
    ...overrides,
  } as never;
}

describe('HrWorkScheduleWriter', () => {
  let transaction: ReturnType<typeof createTransactionClient>;
  let prisma: {
    employee: { findFirst: jest.Mock };
    employeeWorkSchedule: { findFirst: jest.Mock; deleteMany: jest.Mock };
    $transaction: jest.Mock;
  };
  let settingsService: { readSettings: jest.Mock };
  let identityService: { assertOwnerAdmin: jest.Mock };
  let tenantContext: { getTenantId: jest.Mock };
  let siteContext: { listAuthorizedSiteIds: jest.Mock };
  let leaveConversion: {
    applyOnCreate: jest.Mock;
    assertWeekStable: jest.Mock;
    preview: jest.Mock;
  };
  let writer: HrWorkScheduleWriter;

  beforeEach(() => {
    jest.clearAllMocks();
    // Only Date is faked: "today" is 2026-06-15 in the tenant timezone, whatever day CI runs on.
    jest.useFakeTimers({
      now: new Date('2026-06-15T10:00:00.000Z'),
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setInterval',
        'setTimeout',
        'clearImmediate',
        'clearInterval',
        'clearTimeout',
        'queueMicrotask',
      ],
    });
    settingsService = {
      readSettings: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
    };
    transaction = createTransactionClient();
    prisma = {
      employee: {
        findFirst: jest.fn().mockResolvedValue({ id: 'employee-1' }),
      },
      employeeWorkSchedule: {
        findFirst: jest.fn().mockResolvedValue(createSchedule()),
        deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      $transaction: jest.fn(async (callback) => callback(transaction)),
    };
    identityService = { assertOwnerAdmin: jest.fn() };
    leaveConversion = {
      applyOnCreate: jest.fn().mockResolvedValue(undefined),
      assertWeekStable: jest.fn().mockResolvedValue(undefined),
      preview: jest.fn(),
    };
    tenantContext = { getTenantId: jest.fn().mockResolvedValue('tenant-1') };
    siteContext = {
      listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
    };
    writer = new HrWorkScheduleWriter(
      prisma as never,
      identityService as never,
      tenantContext as never,
      siteContext as never,
      settingsService as never,
      leaveConversion as never,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('previewLeaveConversion', () => {
    it('requires owner or admin before reading anything', async () => {
      identityService.assertOwnerAdmin.mockImplementationOnce(() => {
        throw new ForbiddenException('owner or admin required');
      });

      await expect(
        writer.previewLeaveConversion('employee-1', createPayload()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(leaveConversion.preview).not.toHaveBeenCalled();
    });

    it('returns the conversion for a valid week', async () => {
      leaveConversion.preview.mockResolvedValue({ applies: true });

      await expect(
        writer.previewLeaveConversion('employee-1', createPayload()),
      ).resolves.toEqual({ applies: true });
      expect(leaveConversion.preview).toHaveBeenCalledWith(
        'tenant-1',
        'employee-1',
        new Date('2026-09-01T00:00:00.000Z'),
        expect.arrayContaining([
          expect.objectContaining({ weekday: 7, is_working: false }),
        ]),
        undefined,
      );
    });

    it.each([
      ['a planned version', '2999-01-01', 'schedule-1'],
      ['a started version that keeps its date', '2020-01-01', undefined],
    ])('previews %s like PATCH', async (_name, from, expected) => {
      leaveConversion.preview.mockResolvedValue({ applies: false });
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-1', from),
      );

      await writer.previewLeaveConversion(
        'employee-1',
        createPayload({ effectiveFrom: from }),
        'schedule-1',
      );

      expect(leaveConversion.preview.mock.calls[0][4]).toBe(expected);
    });
  });

  describe('createForEmployee', () => {
    it('checks owner or admin before validating or reading anything', async () => {
      identityService.assertOwnerAdmin.mockImplementationOnce(() => {
        throw new ForbiddenException('owner or admin required');
      });

      await expect(
        writer.createForEmployee('employee-1', createPayload()),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.employee.findFirst).not.toHaveBeenCalled();
    });

    it('rejects an invalid week before touching the database', async () => {
      await expect(
        writer.createForEmployee(
          'employee-1',
          createPayload({ days: createWeek().slice(1) }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.employee.findFirst).not.toHaveBeenCalled();
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('creates the version inside a transaction that locks the site', async () => {
      const response = await writer.createForEmployee(
        'employee-1',
        createPayload(),
      );

      expect(transaction.$queryRaw).toHaveBeenCalled();
      const data =
        transaction.employeeWorkSchedule.create.mock.calls[0][0].data;
      expect(data).toEqual(
        expect.objectContaining({
          tenant_id: 'tenant-1',
          employee_id: 'employee-1',
          site_id: 'site-1',
          effective_from: new Date('2026-09-01T00:00:00.000Z'),
        }),
      );
      expect(data.days.create).toHaveLength(7);
      expect(response.id).toBe('schedule-2');
    });

    it('rescales the open leave inside the same transaction', async () => {
      await writer.createForEmployee('employee-1', createPayload());

      expect(leaveConversion.applyOnCreate).toHaveBeenCalledWith(
        transaction,
        'tenant-1',
        'employee-1',
        new Date('2026-09-01T00:00:00.000Z'),
        [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          is_working: weekday <= 5,
          start_time: weekday <= 5 ? '07:30' : null,
          end_time: weekday <= 5 ? '17:00' : null,
          break_minutes: 0,
        })),
      );
    });

    it('names the version that already applies when the new date does not follow it', async () => {
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue({
        effective_from: new Date('2026-06-01T00:00:00.000Z'),
      });

      const failure = await writer
        .createForEmployee('employee-1', createPayload())
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ConflictException);
      expect((failure as ConflictException).getResponse()).toEqual(
        expect.objectContaining({
          code: 'HR_WORK_SCHEDULE_VERSION_CONFLICT',
          conflictingEffectiveFrom: '2026-06-01',
        }),
      );
      expect(transaction.employeeWorkSchedule.create).not.toHaveBeenCalled();
    });

    it('only looks at versions of this tenant and employee that apply or share the date', async () => {
      await writer.createForEmployee('employee-1', createPayload());

      expect(
        transaction.employeeWorkSchedule.findFirst.mock.calls[0][0].where,
      ).toEqual({
        tenant_id: 'tenant-1',
        employee_id: 'employee-1',
        effective_from: { gte: new Date('2026-09-01T00:00:00.000Z') },
        OR: [
          { effective_from: { lte: new Date('2026-06-15T00:00:00.000Z') } },
          { effective_from: new Date('2026-09-01T00:00:00.000Z') },
        ],
      });
    });

    it('allows a version before a planned future version (no blocker found)', async () => {
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue(null);

      const response = await writer.createForEmployee(
        'employee-1',
        createPayload({ effectiveFrom: '2026-09-01' }),
      );

      expect(transaction.employeeWorkSchedule.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            effective_from: new Date('2026-09-01T00:00:00.000Z'),
          }),
        }),
      );
      expect(response.id).toBe('schedule-2');
    });

    it('maps a duplicate effectiveFrom (P2002) to Conflict', async () => {
      transaction.employeeWorkSchedule.create.mockRejectedValue({
        code: 'P2002',
      });

      await expect(
        writer.createForEmployee('employee-1', createPayload()),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('passes other write errors through unchanged', async () => {
      const failure = new Error('connection lost');
      transaction.employeeWorkSchedule.create.mockRejectedValue(failure);

      await expect(
        writer.createForEmployee('employee-1', createPayload()),
      ).rejects.toBe(failure);
    });
  });

  describe('updateForEmployee', () => {
    it('keeps a planned version on its neighbours weekly minutes', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-9', '2026-09-01'),
      );
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-9', '2026-09-01'),
      );

      await writer.updateForEmployee(
        'employee-1',
        'schedule-9',
        createPayload({ effectiveFrom: undefined }),
      );

      expect(leaveConversion.assertWeekStable).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          tenantId: 'tenant-1',
          employeeId: 'employee-1',
          effectiveFrom: new Date('2026-09-01T00:00:00.000Z'),
          excludeScheduleId: 'schedule-9',
          checkPredecessor: true,
        }),
      );
    });

    it('refuses a planned version whose week would change the weekly minutes', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-9', '2026-09-01'),
      );
      leaveConversion.assertWeekStable.mockRejectedValueOnce(
        new BadRequestException('weekly minutes'),
      );

      await expect(
        writer.updateForEmployee(
          'employee-1',
          'schedule-9',
          createPayload({ effectiveFrom: undefined }),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('checks the target date when a planned version is moved to today', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-9', '2026-09-01'),
      );
      transaction.employeeWorkSchedule.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValue(createSchedule('schedule-9', '2026-06-15'));

      await writer.updateForEmployee(
        'employee-1',
        'schedule-9',
        createPayload({ effectiveFrom: '2026-06-15' }),
      );

      expect(leaveConversion.assertWeekStable).toHaveBeenCalledWith(
        prisma,
        expect.objectContaining({
          effectiveFrom: new Date('2026-06-15T00:00:00.000Z'),
        }),
      );
    });

    it('does not check the weekly minutes of a version that already applies', async () => {
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule(),
      );

      await writer.updateForEmployee(
        'employee-1',
        'schedule-1',
        createPayload({ effectiveFrom: undefined }),
      );

      expect(leaveConversion.assertWeekStable).not.toHaveBeenCalled();
    });

    it('replaces the weekday rows of the stored version', async () => {
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule(),
      );

      const response = await writer.updateForEmployee(
        'employee-1',
        'schedule-1',
        createPayload({ effectiveFrom: undefined }),
      );

      expect(transaction.employeeWorkSchedule.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'schedule-1' } },
          data: expect.objectContaining({ site_id: 'site-1' }),
        }),
      );
      expect(
        transaction.employeeWorkScheduleDay.deleteMany,
      ).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', schedule_id: 'schedule-1' },
      });
      expect(
        transaction.employeeWorkScheduleDay.createMany,
      ).toHaveBeenCalledWith({
        data: expect.arrayContaining([
          expect.objectContaining({
            tenant_id: 'tenant-1',
            schedule_id: 'schedule-1',
            weekday: 1,
          }),
        ]),
      });
      expect(response.id).toBe('schedule-1');
    });

    it('keeps the stored site when the correction does not name one', async () => {
      transaction.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule(),
      );

      await writer.updateForEmployee('employee-1', 'schedule-1', {
        days: createWeek(),
      });

      const data =
        transaction.employeeWorkSchedule.update.mock.calls[0][0].data;
      expect(data).not.toHaveProperty('site_id');
    });

    it('moves a version that has not started and checks the new date without itself', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-1', '2062-01-01'),
      );
      transaction.employeeWorkSchedule.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(createSchedule('schedule-1', '2027-02-01'));

      await writer.updateForEmployee(
        'employee-1',
        'schedule-1',
        createPayload({ effectiveFrom: '2027-02-01' }),
      );

      expect(
        transaction.employeeWorkSchedule.findFirst.mock.calls[0][0].where,
      ).toEqual(
        expect.objectContaining({
          tenant_id: 'tenant-1',
          id: { not: 'schedule-1' },
        }),
      );
      expect(
        transaction.employeeWorkSchedule.update.mock.calls[0][0].data,
      ).toEqual(
        expect.objectContaining({
          effective_from: new Date('2027-02-01T00:00:00.000Z'),
        }),
      );
    });

    it('refuses to move a version that already applies', async () => {
      const failure = await writer
        .updateForEmployee(
          'employee-1',
          'schedule-1',
          createPayload({ effectiveFrom: '2027-02-01' }),
        )
        .catch((error: unknown) => error);

      expect((failure as ConflictException).getResponse()).toEqual(
        expect.objectContaining({
          code: 'HR_WORK_SCHEDULE_VERSION_STARTED',
          conflictingEffectiveFrom: '2026-01-01',
        }),
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('reports a missing schedule as NotFound before opening a transaction', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(null);

      await expect(
        writer.updateForEmployee('employee-1', 'schedule-9', createPayload()),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a correction to a site outside the caller authorized sites', async () => {
      await expect(
        writer.updateForEmployee(
          'employee-1',
          'schedule-1',
          createPayload({ siteId: 'site-2' }),
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects retargeting a schedule stored at an unauthorized site to an authorized site', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue({
        ...createSchedule('schedule-1', '2026-01-01'),
        site_id: 'site-2',
      });

      await expect(
        writer.updateForEmployee(
          'employee-1',
          'schedule-1',
          createPayload({ siteId: 'site-1' }),
        ),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('maps a schedule row that disappears mid-update (P2025) to NotFound', async () => {
      transaction.employeeWorkSchedule.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError(
          'Record to update not found.',
          {
            code: 'P2025',
            clientVersion: 'test',
          },
        ),
      );

      await expect(
        writer.updateForEmployee(
          'employee-1',
          'schedule-1',
          createPayload({ effectiveFrom: undefined }),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(
        transaction.employeeWorkScheduleDay.deleteMany,
      ).not.toHaveBeenCalled();
    });
  });

  describe('deleteForEmployee', () => {
    it('deletes a version that has not started, scoped to tenant and employee', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(
        createSchedule('schedule-9', '2062-01-01'),
      );

      await writer.deleteForEmployee('employee-1', 'schedule-9');

      expect(prisma.employeeWorkSchedule.deleteMany).toHaveBeenCalledWith({
        where: {
          id: 'schedule-9',
          tenant_id: 'tenant-1',
          employee_id: 'employee-1',
        },
      });
    });

    it('rejects deleting a schedule stored at an unauthorized site', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue({
        ...createSchedule('schedule-9', '2062-01-01'),
        site_id: 'site-2',
      });

      await expect(
        writer.deleteForEmployee('employee-1', 'schedule-9'),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
      expect(prisma.employeeWorkSchedule.deleteMany).not.toHaveBeenCalled();
    });

    it('keeps a version that already applies', async () => {
      const failure = await writer
        .deleteForEmployee('employee-1', 'schedule-1')
        .catch((error: unknown) => error);

      expect((failure as ConflictException).getResponse()).toEqual(
        expect.objectContaining({ code: 'HR_WORK_SCHEDULE_VERSION_STARTED' }),
      );
      expect(prisma.employeeWorkSchedule.deleteMany).not.toHaveBeenCalled();
    });

    it('requires owner or admin', async () => {
      identityService.assertOwnerAdmin.mockImplementationOnce(() => {
        throw new ForbiddenException('owner or admin required');
      });

      await expect(
        writer.deleteForEmployee('employee-1', 'schedule-9'),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('reports an unknown version as NotFound', async () => {
      prisma.employeeWorkSchedule.findFirst.mockResolvedValue(null);

      await expect(
        writer.deleteForEmployee('employee-1', 'schedule-9'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
