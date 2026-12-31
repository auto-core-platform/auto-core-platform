import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LeaveRequestStatus, LeaveType } from '@prisma/client';
import { HrLeaveService } from './hr-leave.service.js';
import { HrWorkdayService } from './hr-workday.service.js';

describe('HrLeaveService', () => {
  let service: HrLeaveService;
  const mockPrisma = {
    employee: {
      findFirst: jest.fn(),
      findFirstOrThrow: jest.fn(),
      updateMany: jest.fn(),
    },
    employeeLeaveReminder: { findFirst: jest.fn() },
    employeeLeaveBalance: {
      findFirst: jest.fn(),
      create: jest.fn(),
      upsert: jest.fn(),
      updateMany: jest.fn(),
    },
    leaveRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      aggregate: jest.fn(),
    },
    leaveNotice: {
      create: jest.fn().mockResolvedValue({ id: 'notice-1' }),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    notificationOutbox: {
      createMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    user: { findFirst: jest.fn() },
    site: { findFirst: jest.fn().mockResolvedValue(null) },
    tenant: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ leave_requires_approval: false }),
      update: jest.fn(),
    },
    $transaction: jest.fn((cb: (tx: unknown) => unknown): unknown =>
      cb(mockPrisma),
    ),
  };
  const mockTenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({
      userId: 'fb-user-1',
      email: 'test@example.com',
      role: 'ADMIN',
    }),
  };
  const mockIdentityService = {
    resolveMe: jest.fn(),
    assertOwnerAdmin: jest.fn(),
  };
  const mockWorkdayService = {
    loadTenantCalendar: jest.fn().mockResolvedValue({
      timezone: 'Europe/Vienna',
      openingHours: [],
      holidays: [],
    }),
    countChargeableMinutes: jest.fn(),
    countChargeable: jest.fn(),
    countChargeableMinutesForTenant: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.leaveNotice.create.mockResolvedValue({ id: 'notice-1' });
    mockPrisma.notificationOutbox.createMany.mockResolvedValue({ count: 1 });
    service = new HrLeaveService(
      mockPrisma as any,
      mockTenantContext as any,
      mockIdentityService as any,
      mockWorkdayService as any,
    );
  });

  // ── createMyLeave / createLeaveBooking ────────────────────────────────────

  describe('createMyLeave / createLeaveBooking', () => {
    describe('start in the past (AUT-1424)', () => {
      const salesUser = {
        userId: 'fb-user-2',
        email: 'sales@example.com',
        role: 'SALES',
      };

      beforeEach(() => {
        jest.useFakeTimers({ now: new Date('2026-12-06T10:00:00.000Z') });
        mockIdentityService.resolveMe.mockResolvedValue({
          id: 'emp-1',
          annual_leave_minutes: 12875,
        });
      });

      afterEach(() => {
        jest.useRealTimers();
      });

      it('rejects a non-admin booking that starts before today with 400 LEAVE_START_IN_PAST', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue(salesUser);
        const rejection = service.createMyLeave({
          startOn: '2026-11-23',
          endOn: '2026-11-24',
        });
        await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
        await expect(rejection).rejects.toMatchObject({
          response: { code: 'LEAVE_START_IN_PAST' },
        });
        expect(mockPrisma.leaveRequest.create).not.toHaveBeenCalled();
      });

      it('lets a non-admin book starting today (tenant timezone)', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue(salesUser);
        mockWorkdayService.countChargeableMinutes.mockResolvedValue(0);
        // Today in Vienna; zero workdays proves the past-check passed.
        await expect(
          service.createMyLeave({ startOn: '2026-12-06', endOn: '2026-12-06' }),
        ).rejects.toMatchObject({ response: { code: 'LEAVE_NO_WORKDAYS' } });
      });

      it('lets an admin book in the past through createMyLeave', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          ...salesUser,
          role: 'ADMIN',
        });
        mockWorkdayService.countChargeableMinutes.mockResolvedValue(0);
        await expect(
          service.createMyLeave({ startOn: '2026-11-23', endOn: '2026-11-24' }),
        ).rejects.toMatchObject({ response: { code: 'LEAVE_NO_WORKDAYS' } });
      });
    });

    describe('range over the year boundary', () => {
      const created = (startOn: string, endOn: string, minutes: number) => ({
        id: `leave-${startOn}`,
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        start_on: new Date(`${startOn}T00:00:00.000Z`),
        end_on: new Date(`${endOn}T00:00:00.000Z`),
        status: LeaveRequestStatus.BOOKED,
        leave_type: 'VACATION',
        minutes_charged: minutes,
        note: null,
        created_by_user_id: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      beforeEach(() => {
        mockIdentityService.resolveMe.mockResolvedValue({
          id: 'emp-1',
          annual_leave_minutes: 12875,
        });
        mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
        mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
          allowance_minutes: 12875,
          carryover_minutes: 0,
        });
        mockPrisma.leaveRequest.aggregate.mockResolvedValue({
          _sum: { minutes_charged: 0 },
        });
        mockPrisma.leaveRequest.create.mockImplementation(
          ({ data }: { data: { start_on: Date; end_on: Date } }) =>
            Promise.resolve(
              created(
                data.start_on.toISOString().slice(0, 10),
                data.end_on.toISOString().slice(0, 10),
                0,
              ),
            ),
        );
      });

      it('splits into one booking per calendar year, each charged to its own balance', async () => {
        mockWorkdayService.countChargeableMinutes
          .mockResolvedValueOnce(4 * 480)
          .mockResolvedValueOnce(5 * 480);

        const result = await service.createMyLeave({
          startOn: '2026-12-28',
          endOn: '2027-01-08',
        });

        expect(result.startOn).toBe('2026-12-28');
        expect(mockPrisma.leaveRequest.create).toHaveBeenCalledTimes(2);
        const data = mockPrisma.leaveRequest.create.mock.calls.map(
          ([arg]) => arg.data,
        );
        expect(data[0]).toMatchObject({
          tenant_id: 'tenant-1',
          start_on: new Date('2026-12-28T00:00:00.000Z'),
          end_on: new Date('2026-12-31T00:00:00.000Z'),
          leave_type: 'VACATION',
          minutes_charged: 1920,
        });
        expect(data[1]).toMatchObject({
          tenant_id: 'tenant-1',
          start_on: new Date('2027-01-01T00:00:00.000Z'),
          end_on: new Date('2027-01-08T00:00:00.000Z'),
          leave_type: 'VACATION',
          minutes_charged: 2400,
        });
        expect(
          mockPrisma.employeeLeaveBalance.upsert.mock.calls.map(
            ([arg]) => arg.where.tenant_id_employee_id_year.year,
          ),
        ).toEqual([2026, 2027]);
        expect(mockPrisma.leaveRequest.aggregate).toHaveBeenCalledTimes(2);
      });

      it('rejects with 409 when the balance of one year is insufficient', async () => {
        mockWorkdayService.countChargeableMinutes
          .mockResolvedValueOnce(1920)
          .mockResolvedValueOnce(2400);
        mockPrisma.leaveRequest.aggregate
          .mockResolvedValueOnce({ _sum: { minutes_charged: 0 } })
          .mockResolvedValueOnce({ _sum: { minutes_charged: 11000 } });

        await expect(
          service.createMyLeave({ startOn: '2026-12-28', endOn: '2027-01-08' }),
        ).rejects.toMatchObject({
          response: { code: 'LEAVE_INSUFFICIENT_BALANCE' },
        });
      });

      it('drops a year part without workdays', async () => {
        mockWorkdayService.countChargeableMinutes
          .mockResolvedValueOnce(0)
          .mockResolvedValueOnce(2400);

        await service.createMyLeave({
          startOn: '2026-12-31',
          endOn: '2027-01-08',
        });

        expect(mockPrisma.leaveRequest.create).toHaveBeenCalledTimes(1);
      });

      it('rejects with 400 when no part has workdays', async () => {
        mockWorkdayService.countChargeableMinutes.mockResolvedValue(0);

        await expect(
          service.createMyLeave({ startOn: '2026-12-31', endOn: '2027-01-01' }),
        ).rejects.toMatchObject({ response: { code: 'LEAVE_NO_WORKDAYS' } });
      });
    });

    it('rejects a booking before the hire date with LEAVE_BEFORE_HIRE_DATE', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
        hired_on: new Date('2026-09-01T00:00:00.000Z'),
      });
      const rejection = service.createMyLeave({
        startOn: '2026-08-31',
        endOn: '2026-08-31',
      });
      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_BEFORE_HIRE_DATE', hiredOn: '2026-09-01' },
      });
      expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects endOn before startOn with 400', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      await expect(
        service.createMyLeave({
          startOn: '2026-09-05',
          endOn: '2026-09-01',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects zero chargeable minutes with 400', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(0);
      await expect(
        service.createMyLeave({
          startOn: '2026-08-30',
          endOn: '2026-08-30',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects overlapping BOOKED range with 409', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        id: 'existing-booking',
        start_on: new Date('2026-08-31T00:00:00.000Z'),
        end_on: new Date('2026-09-02T00:00:00.000Z'),
      });

      const rejection = service.createMyLeave({
        startOn: '2026-09-01',
        endOn: '2026-09-05',
      });
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: {
          code: 'LEAVE_OVERLAP',
          startOn: '2026-08-31',
          endOn: '2026-09-02',
        },
      });
      expect(mockPrisma.leaveRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
          }),
        }),
      );
    });

    it('rejects booking when minutesCharged exceeds remaining leave with 409', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(5150);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 10300 },
      });

      const rejection = service.createMyLeave({
        startOn: '2026-09-01',
        endOn: '2026-09-12',
      });
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: {
          code: 'LEAVE_INSUFFICIENT_BALANCE',
          requestedHours: '85.8',
          remainingHours: '42.9',
        },
      });
      expect(mockPrisma.leaveRequest.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
          }),
        }),
      );
    });

    it('successfully creates booking and snapshots minutes_charged', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 0 },
      });
      mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-pg-1' });
      mockPrisma.leaveRequest.create.mockResolvedValue({
        id: 'leave-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-09-01T00:00:00.000Z'),
        end_on: new Date('2026-09-05T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: 'VACATION',
        minutes_charged: 2850,
        note: 'Holiday',
        created_by_user_id: 'user-pg-1',
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createMyLeave({
        startOn: '2026-09-01',
        endOn: '2026-09-05',
        note: 'Holiday',
      });
      expect(result.id).toBe('leave-1');
      expect(result.minutesCharged).toBe(2850);
      expect(result.status).toBe('BOOKED');
    });

    describe('leave type (AUT-1433)', () => {
      const employee = {
        id: 'emp-1',
        annual_leave_minutes: 1000,
        hired_on: null,
      };

      afterEach(() => {
        mockPrisma.leaveRequest.create.mockReset();
        mockPrisma.leaveRequest.findFirst.mockReset();
        mockPrisma.employee.findFirst.mockReset();
        mockPrisma.employeeLeaveBalance.upsert.mockReset();
        mockPrisma.leaveRequest.aggregate.mockReset();
      });

      beforeEach(() => {
        mockPrisma.employee.findFirst.mockResolvedValue(employee);
        mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
        mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
        mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-pg-1' });
        mockPrisma.leaveRequest.create.mockImplementation(
          ({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({
              id: 'leave-1',
              ...data,
              start_on: new Date('2026-09-01T00:00:00.000Z'),
              end_on: new Date('2026-09-05T00:00:00.000Z'),
              cancel_reason: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            }),
        );
      });

      it('books SICK without touching the balance, even when it is insufficient', async () => {
        const result = await service.createEmployeeLeave({
          employeeId: 'emp-1',
          startOn: '2026-09-01',
          endOn: '2026-09-05',
          leaveType: 'SICK',
        });
        expect(result.leaveType).toBe('SICK');
        expect(result.minutesCharged).toBe(2850);
        expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
        expect(mockPrisma.leaveRequest.aggregate).not.toHaveBeenCalled();
        expect(mockPrisma.leaveRequest.create).toHaveBeenCalledWith(
          expect.objectContaining({
            data: expect.objectContaining({ leave_type: 'SICK' }),
          }),
        );
      });

      it('defaults to VACATION and still enforces the balance', async () => {
        mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
          allowance_minutes: 1000,
          carryover_minutes: 0,
        });
        mockPrisma.leaveRequest.aggregate.mockResolvedValue({
          _sum: { minutes_charged: 0 },
        });
        await expect(
          service.createEmployeeLeave({
            employeeId: 'emp-1',
            startOn: '2026-09-01',
            endOn: '2026-09-05',
          }),
        ).rejects.toMatchObject({
          response: { code: 'LEAVE_INSUFFICIENT_BALANCE' },
        });
        expect(mockPrisma.leaveRequest.aggregate).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              tenant_id: 'tenant-1',
              leave_type: 'VACATION',
            }),
          }),
        );
        expect(mockPrisma.leaveRequest.create).not.toHaveBeenCalled();
      });

      it('self-booking is always VACATION', async () => {
        mockIdentityService.resolveMe.mockResolvedValue(employee);
        mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
          allowance_minutes: 12875,
          carryover_minutes: 0,
        });
        mockPrisma.leaveRequest.aggregate.mockResolvedValue({
          _sum: { minutes_charged: 0 },
        });
        const result = await service.createMyLeave({
          startOn: '2026-09-01',
          endOn: '2026-09-05',
        });
        expect(result.leaveType).toBe('VACATION');
      });
    });

    describe('team list masking (AUT-1433)', () => {
      const rows = [
        {
          id: 'l1',
          employee_id: 'emp-1',
          start_on: new Date('2026-09-01T00:00:00.000Z'),
          end_on: new Date('2026-09-02T00:00:00.000Z'),
          status: 'BOOKED',
          leave_type: 'SICK',
          minutes_charged: 960,
          note: 'Grippe',
          cancel_reason: null,
          created_by_user_id: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ];

      afterEach(() => {
        mockPrisma.leaveRequest.findMany.mockReset();
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'fb-user-1',
          email: 'test@example.com',
          role: 'ADMIN',
        });
      });

      it('shows SICK details to ADMIN and scopes the query to the tenant', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'ADMIN',
        });
        mockPrisma.leaveRequest.findMany.mockResolvedValue(rows);
        const [row] = await service.listTeamLeave({});
        expect(row.leaveType).toBe('SICK');
        expect(row.note).toBe('Grippe');
        expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: 'tenant-1' }),
          }),
        );
      });

      it('shows every colleague leave type only as ABSENT to SALES (AUT-3096)', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'SALES',
        });
        mockPrisma.employee.findFirst.mockResolvedValue({ id: 'emp-sales' });
        const types = [
          'VACATION',
          'TIME_OFF_IN_LIEU',
          'SICK',
          'SPECIAL',
          'VOCATIONAL_SCHOOL',
          'OTHER',
        ];
        mockPrisma.leaveRequest.findMany.mockResolvedValue(
          types.map((leave_type) => ({ ...rows[0], leave_type })),
        );
        const result = await service.listTeamLeave({});
        expect(result.map((row) => [row.leaveType, row.note])).toEqual(
          types.map(() => ['ABSENT', null]),
        );
      });

      it('returns SALES only booked colleague rows but every own status (AUT-3096)', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'fb-sales',
          role: 'SALES',
        });
        mockPrisma.employee.findFirst.mockResolvedValue({ id: 'emp-sales' });
        const row = (id: string, employee_id: string, status: string) => ({
          ...rows[0],
          id,
          employee_id,
          status,
          leave_type: 'VACATION',
        });
        mockPrisma.leaveRequest.findMany.mockResolvedValue([
          row('colleague-booked', 'emp-colleague', 'BOOKED'),
          row('colleague-requested', 'emp-colleague', 'REQUESTED'),
          row('colleague-rejected', 'emp-colleague', 'REJECTED'),
          row('colleague-cancelled', 'emp-colleague', 'CANCELLED'),
          row('own-requested', 'emp-sales', 'REQUESTED'),
          row('own-rejected', 'emp-sales', 'REJECTED'),
        ]);
        const result = await service.listTeamLeave({});
        expect(result.map((r) => [r.id, r.status, r.leaveType])).toEqual([
          ['colleague-booked', 'BOOKED', 'ABSENT'],
          ['own-requested', 'REQUESTED', 'VACATION'],
          ['own-rejected', 'REJECTED', 'VACATION'],
        ]);
      });

      it('returns OWNER colleague rows of every status (AUT-3096)', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'OWNER',
        });
        const statuses = ['BOOKED', 'REQUESTED', 'REJECTED', 'CANCELLED'];
        mockPrisma.leaveRequest.findMany.mockResolvedValue(
          statuses.map((status) => ({ ...rows[0], status })),
        );
        const result = await service.listTeamLeave({});
        expect(result.map((r) => r.status)).toEqual(statuses);
      });

      it('returns an empty list to SALES when nobody is absent (AUT-3096)', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'SALES',
        });
        mockPrisma.leaveRequest.findMany.mockResolvedValue([]);
        await expect(service.listTeamLeave({})).resolves.toEqual([]);
      });

      it('masks foreign type, notes and reasons for SALES while keeping own type and notes visible', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'fb-sales',
          email: 'sales@example.com',
          role: 'SALES',
        });
        mockPrisma.employee.findFirst.mockResolvedValue({ id: 'emp-sales' });
        mockPrisma.leaveRequest.findMany.mockResolvedValue([
          {
            ...rows[0],
            id: 'foreign-special',
            minutes_charged: 480,
            employee_id: 'emp-colleague',
            leave_type: 'SPECIAL',
            note: 'Arzttermin Gynäkologin',
            cancel_reason: 'Verschoben',
            reject_reason: 'Besetzung',
          },
          {
            ...rows[0],
            id: 'own-sick',
            minutes_charged: 450,
            employee_id: 'emp-sales',
            leave_type: 'SICK',
            note: 'Grippe',
            cancel_reason: 'Selbst storniert',
            reject_reason: 'Eigene Ablehnung',
          },
        ]);

        const result = await service.listTeamLeave({});
        expect(mockPrisma.employee.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({ tenant_id: 'tenant-1' }),
          }),
        );
        expect(result[0]).toMatchObject({
          id: 'foreign-special',
          leaveType: 'ABSENT',
          minutesCharged: null,
          note: null,
          cancelReason: null,
          rejectReason: null,
        });
        expect(result[1]).toMatchObject({
          id: 'own-sick',
          leaveType: 'SICK',
          minutesCharged: 450,
          note: 'Grippe',
          cancelReason: 'Selbst storniert',
          rejectReason: 'Eigene Ablehnung',
        });
      });

      it('keeps all notes, cancelReason and rejectReason visible for ADMIN/OWNER', async () => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'ADMIN',
        });
        mockPrisma.leaveRequest.findMany.mockResolvedValue([
          {
            ...rows[0],
            id: 'foreign-special',
            employee_id: 'emp-colleague',
            leave_type: 'SPECIAL',
            note: 'Pflegefreistellung Sohn Max',
            cancel_reason: 'Verschoben',
            reject_reason: 'Besetzung',
          },
        ]);

        const [row] = await service.listTeamLeave({});
        expect(row).toMatchObject({
          note: 'Pflegefreistellung Sohn Max',
          cancelReason: 'Verschoben',
          rejectReason: 'Besetzung',
        });
      });
    });

    it('locks the employee and runs all checks and the write on the same transaction client', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      const order: string[] = [];
      const tx = {
        employee: {
          updateMany: jest.fn(() => {
            order.push('lock');
            return Promise.resolve({ count: 1 });
          }),
        },
        employeeLeaveBalance: {
          upsert: jest.fn(() => {
            order.push('balance');
            return Promise.resolve({
              allowance_minutes: 12875,
              carryover_minutes: 0,
            });
          }),
        },
        leaveRequest: {
          findFirst: jest.fn(() => {
            order.push('overlap');
            return Promise.resolve(null);
          }),
          aggregate: jest.fn(() => {
            order.push('aggregate');
            return Promise.resolve({ _sum: { minutes_charged: 0 } });
          }),
          create: jest.fn(() => {
            order.push('create');
            return Promise.resolve({
              id: 'leave-1',
              employee_id: 'emp-1',
              start_on: new Date('2026-09-01T00:00:00.000Z'),
              end_on: new Date('2026-09-05T00:00:00.000Z'),
              status: LeaveRequestStatus.BOOKED,
              leave_type: 'VACATION',
              minutes_charged: 2850,
              note: null,
              created_by_user_id: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            });
          }),
        },
      };
      mockPrisma.$transaction.mockImplementationOnce(
        (cb: (t: unknown) => unknown) => cb(tx),
      );

      await service.createMyLeave({
        startOn: '2026-09-01',
        endOn: '2026-09-05',
      });

      expect(order).toEqual([
        'lock',
        'overlap',
        'balance',
        'aggregate',
        'create',
      ]);
      expect(mockPrisma.leaveRequest.findFirst).not.toHaveBeenCalled();
      expect(mockPrisma.leaveRequest.aggregate).not.toHaveBeenCalled();
      expect(mockPrisma.leaveRequest.create).not.toHaveBeenCalled();
      expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
    });

    it('throws 404 when the employee row cannot be locked', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      mockPrisma.employee.updateMany.mockResolvedValueOnce({ count: 0 });

      await expect(
        service.createMyLeave({ startOn: '2026-09-01', endOn: '2026-09-05' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(mockPrisma.leaveRequest.create).not.toHaveBeenCalled();
    });
  });

  // ── getMyLeave ────────────────────────────────────────────────────────────

  describe('previewLeave', () => {
    const query = {
      employeeId: 'emp-2',
      startOn: '2026-12-21',
      endOn: '2026-12-31',
    };

    beforeEach(() => {
      mockIdentityService.assertOwnerAdmin.mockReset();
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        annual_leave_minutes: 12000,
      });
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 2000 },
      });
      mockWorkdayService.countChargeable.mockResolvedValue({
        minutes: 4320,
        workdays: 8,
        missingHolidayYear: null,
      });
    });

    it('returns workdays and remaining before/after for an employee', async () => {
      const result = await service.previewLeave(query);

      expect(mockIdentityService.assertOwnerAdmin).toHaveBeenCalledTimes(1);
      expect(mockPrisma.employee.findFirst).toHaveBeenCalledWith({
        where: { id: 'emp-2', tenant_id: 'tenant-1' },
      });
      expect(result).toEqual({
        workdays: 8,
        minutesCharged: 4320,
        bookable: true,
        parts: [
          {
            year: 2026,
            workdays: 8,
            minutesCharged: 4320,
            remainingBeforeMinutes: 10000,
            remainingAfterMinutes: 5680,
            bookable: true,
            accruedMinutes: null,
          },
        ],
        missingHolidayYear: null,
      });
      expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
    });

    it('AUT-4225: reports the year without holidays, also for the own preview', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-2',
        annual_leave_minutes: 12000,
        hired_on: null,
      });
      mockWorkdayService.countChargeable.mockResolvedValue({
        minutes: 4320,
        workdays: 8,
        missingHolidayYear: 2026,
      });

      const result = await service.previewLeave({
        startOn: query.startOn,
        endOn: query.endOn,
      });

      expect(result.missingHolidayYear).toBe(2026);
    });

    it('AUT-3104: leaves the edited booking out of the booked total, within the tenant', async () => {
      await service.previewLeave({
        ...query,
        excludeLeaveId: 'leave-1',
      });

      expect(mockPrisma.leaveRequest.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-2',
            id: { not: 'leave-1' },
          }),
        }),
      );
    });

    it('uses the stored balance with carryover and scopes bookings to the tenant', async () => {
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue({
        allowance_minutes: 5000,
        carryover_minutes: 1000,
      });

      const result = await service.previewLeave(query);

      expect(result.parts[0].remainingBeforeMinutes).toBe(4000);
      expect(mockPrisma.leaveRequest.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-2',
          }),
        }),
      );
    });

    it('is not bookable when the remaining leave is too small', async () => {
      mockWorkdayService.countChargeable.mockResolvedValue({
        minutes: 11000,
        workdays: 20,
      });

      const result = await service.previewLeave(query);

      expect(result.parts[0].remainingAfterMinutes).toBe(-1000);
      expect(result.bookable).toBe(false);
    });

    it('is not bookable when the range has no chargeable day', async () => {
      mockWorkdayService.countChargeable.mockResolvedValue({
        minutes: 0,
        workdays: 0,
      });

      const result = await service.previewLeave(query);

      expect(result.workdays).toBe(0);
      expect(result.parts).toEqual([]);
      expect(result.bookable).toBe(false);
    });

    it('prorates the allowance in the hire year like the booking', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        annual_leave_minutes: 12000,
        hired_on: new Date('2026-09-01T00:00:00.000Z'),
      });

      const result = await service.previewLeave(query);

      // 4 of 12 months = 4000 minutes, minus 2000 already booked
      expect(result.parts[0].remainingBeforeMinutes).toBe(2000);
      expect(result.parts[0].remainingAfterMinutes).toBe(-2320);
      expect(result.bookable).toBe(false);
    });

    it('only hints when a booking exceeds the leave earned in the first six months', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        annual_leave_minutes: 12000,
        hired_on: new Date('2026-07-01T00:00:00.000Z'),
      });

      const result = await service.previewLeave(query);

      // AT: 6 started months by 21 December = 6000 minutes, 2000 booked + 4320 requested
      expect(result.parts[0].accruedMinutes).toBe(6000);
      expect(result.parts[0].remainingBeforeMinutes).toBe(10000);
      expect(result.bookable).toBe(true);
    });

    describe('first six months over New Year', () => {
      const bookedByYear = (minutes: Record<number, number>) =>
        mockPrisma.leaveRequest.aggregate.mockImplementation(
          (args: { where: { start_on: { gte: Date } } }) =>
            Promise.resolve({
              _sum: {
                minutes_charged:
                  minutes[args.where.start_on.gte.getUTCFullYear()] ?? 0,
              },
            }),
        );

      beforeEach(() => {
        mockPrisma.employee.findFirst.mockResolvedValue({
          id: 'emp-2',
          annual_leave_minutes: 12000,
          hired_on: new Date('2026-09-01T00:00:00.000Z'),
        });
        mockWorkdayService.countChargeable.mockResolvedValue({
          minutes: 4800,
          workdays: 10,
        });
      });

      it.each([0, 4000])(
        'counts the hire year bookings and not its carryover of %d minutes',
        async (carryover_minutes) => {
          mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue({
            allowance_minutes: 12000,
            carryover_minutes,
          });
          bookedByYear({ 2026: 3840 });

          const result = await service.previewLeave({
            ...query,
            startOn: '2027-02-01',
            endOn: '2027-02-12',
          });

          // AT: 6 started months by 1 February = 6000 minutes, 3840 + 4800 used
          expect(result.parts[0].accruedMinutes).toBe(6000);
          expect(result.bookable).toBe(true);
        },
      );

      it('counts the December part of a request into the January part', async () => {
        bookedByYear({});
        mockWorkdayService.countChargeable.mockResolvedValue({
          minutes: 3000,
          workdays: 6,
        });

        const result = await service.previewLeave({
          ...query,
          startOn: '2026-12-28',
          endOn: '2027-01-08',
        });

        // 5 started months by 1 January = 5000 minutes, 3000 + 3000 requested
        expect(result.parts.map((part) => part.accruedMinutes)).toEqual([
          null,
          5000,
        ]);
      });
    });

    it('rejects a start before the hire date like the booking', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-2',
        annual_leave_minutes: 12000,
        hired_on: new Date('2026-12-25T00:00:00.000Z'),
      });

      await expect(service.previewLeave(query)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(mockWorkdayService.countChargeable).not.toHaveBeenCalled();
    });

    it('previews for the linked employee without employeeId', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12000,
      });

      await service.previewLeave({
        startOn: query.startOn,
        endOn: query.endOn,
      });

      expect(mockIdentityService.assertOwnerAdmin).not.toHaveBeenCalled();
      expect(mockWorkdayService.countChargeable).toHaveBeenCalledWith(
        'tenant-1',
        'emp-1',
        '2026-12-21',
        '2026-12-31',
        'Europe/Vienna',
        [],
        [],
      );
    });

    it('rejects previewing another employee for non-admins', async () => {
      mockIdentityService.assertOwnerAdmin.mockImplementation(() => {
        throw new ForbiddenException('Tenant admin access is required.');
      });

      await expect(service.previewLeave(query)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(mockWorkdayService.countChargeable).not.toHaveBeenCalled();
    });

    it('rejects an employee of another tenant with 404', async () => {
      mockPrisma.employee.findFirst.mockResolvedValue(null);

      await expect(service.previewLeave(query)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('previews each year part of a range over New Year with its own balance', async () => {
      mockWorkdayService.countChargeable
        .mockResolvedValueOnce({ minutes: 1000, workdays: 2 })
        .mockResolvedValueOnce({ minutes: 3000, workdays: 6 });
      mockPrisma.employeeLeaveBalance.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          allowance_minutes: 2000,
          carryover_minutes: 0,
        });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 0 },
      });

      const result = await service.previewLeave({
        ...query,
        startOn: '2026-12-28',
        endOn: '2027-01-08',
      });

      expect(result.workdays).toBe(8);
      expect(result.minutesCharged).toBe(4000);
      expect(result.parts).toEqual([
        {
          year: 2026,
          workdays: 2,
          minutesCharged: 1000,
          remainingBeforeMinutes: 12000,
          remainingAfterMinutes: 11000,
          bookable: true,
          accruedMinutes: null,
        },
        {
          year: 2027,
          workdays: 6,
          minutesCharged: 3000,
          remainingBeforeMinutes: 2000,
          remainingAfterMinutes: -1000,
          bookable: false,
          accruedMinutes: null,
        },
      ]);
      expect(result.bookable).toBe(false);
    });
  });

  describe('getMyLeave', () => {
    it('returns yearly balance, remaining minutes, and bookings list', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue({
        id: 'bal-1',
        employee_id: 'emp-1',
        year: 2026,
        allowance_minutes: 12875,
        carryover_minutes: 1030,
      });
      mockPrisma.leaveRequest.findMany.mockResolvedValue([
        {
          id: 'l1',
          employee_id: 'emp-1',
          employee: { id: 'emp-1', name: 'Thomas Brunner', role: 'MECHANIC' },
          start_on: new Date('2026-06-01T00:00:00.000Z'),
          end_on: new Date('2026-06-05T00:00:00.000Z'),
          status: LeaveRequestStatus.BOOKED,
          leave_type: 'VACATION',
          minutes_charged: 2850,
          note: null,
          created_by_user_id: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      ]);

      const result = await service.getMyLeave(2026);
      expect(result.year).toBe(2026);
      expect(result.allowanceMinutes).toBe(12875);
      expect(result.carryoverMinutes).toBe(1030);
      expect(result.remainingMinutes).toBe(11055);
      expect(result.bookings).toHaveLength(1);
      expect(result.bookings[0].employee?.name).toBe('Thomas Brunner');
      expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
          }),
          include: {
            employee: { select: { id: true, name: true, role: true } },
          },
        }),
      );
    });
    it('AUT-1433: remaining leave ignores SICK and SPECIAL rows', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
        hired_on: null,
      });
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      const row = (
        id: string,
        leave_type: string,
        minutes_charged: number,
      ) => ({
        id,
        employee_id: 'emp-1',
        start_on: new Date('2026-06-01T00:00:00.000Z'),
        end_on: new Date('2026-06-05T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type,
        minutes_charged,
        note: null,
        created_by_user_id: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.leaveRequest.findMany.mockResolvedValue([
        row('l1', 'VACATION', 1000),
        row('l2', 'SICK', 2000),
        row('l3', 'SPECIAL', 3000),
      ]);

      const result = await service.getMyLeave(2026);

      expect(result.remainingMinutes).toBe(11875);
      expect(result.bookings.map((b) => b.leaveType)).toEqual([
        'VACATION',
        'SICK',
        'SPECIAL',
      ]);
    });
  });

  describe('getMyLeave without stored balance', () => {
    it('derives allowance from the employee and writes nothing', async () => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
        hired_on: null,
      });
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.findMany.mockResolvedValue([]);

      const result = await service.getMyLeave(2045);

      expect(result.allowanceMinutes).toBe(12875);
      expect(result.carryoverMinutes).toBe(0);
      expect(result.remainingMinutes).toBe(12875);
      expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
      expect(mockPrisma.employeeLeaveBalance.create).not.toHaveBeenCalled();
    });
  });

  // ── cancelLeave ───────────────────────────────────────────────────────────

  describe('cancelLeave', () => {
    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-11-30T12:00:00.000Z') });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it.each([LeaveRequestStatus.BOOKED, LeaveRequestStatus.REQUESTED])(
      'allows an employee to cancel own future %s leave',
      async (status) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'SALES',
        });
        mockIdentityService.resolveMe.mockResolvedValue({ id: 'emp-1' });
        mockPrisma.leaveRequest.findFirst.mockResolvedValue({
          id: 'leave-1',
          employee_id: 'emp-1',
          start_on: new Date('2026-12-01T00:00:00.000Z'),
          status,
          leave_type: 'VACATION',
        });
        mockPrisma.leaveRequest.update.mockResolvedValue({
          id: 'leave-1',
          employee_id: 'emp-1',
          start_on: new Date('2026-12-01T00:00:00.000Z'),
          end_on: new Date('2026-12-05T00:00:00.000Z'),
          status: LeaveRequestStatus.CANCELLED,
          leave_type: 'VACATION',
          minutes_charged: 2850,
          note: null,
          created_by_user_id: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });

        const result = await service.cancelLeave('leave-1');
        expect(mockPrisma.leaveRequest.update).toHaveBeenCalledWith(
          expect.objectContaining({
            data: {
              status: LeaveRequestStatus.CANCELLED,
              cancel_reason: null,
            },
          }),
        );
        expect(result.status).toBe('CANCELLED');
      },
    );

    it.each([
      ['a trimmed reason', { reason: '  Krankheit ' }, 'Krankheit'],
      ['whitespace only', { reason: '   ' }, null],
      ['no reason', undefined, null],
    ])('stores %s as cancel_reason', async (_name, dto, expected) => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({ role: 'OWNER' });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        id: 'leave-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-12-01T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
      });
      mockPrisma.leaveRequest.update.mockResolvedValue({
        id: 'leave-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-12-01T00:00:00.000Z'),
        end_on: new Date('2026-12-05T00:00:00.000Z'),
        status: LeaveRequestStatus.CANCELLED,
        leave_type: 'VACATION',
        minutes_charged: 2400,
        note: null,
        cancel_reason: expected,
        created_by_user_id: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.cancelLeave('leave-1', dto);

      expect(mockPrisma.leaveRequest.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: expect.any(String) }),
        }),
      );
      expect(mockPrisma.leaveRequest.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            status: LeaveRequestStatus.CANCELLED,
            cancel_reason: expected,
          },
        }),
      );
      expect(result.cancelReason).toBe(expected);
    });

    it.each(
      Object.values(LeaveType).filter((type) => type !== LeaveType.VACATION),
    )(
      'refuses self-cancel of own %s with LEAVE_CANCEL_OFFICE_ONLY (AUT-4223)',
      async (leaveType) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          role: 'TECH',
        });
        mockIdentityService.resolveMe.mockResolvedValue({ id: 'emp-1' });
        mockPrisma.leaveRequest.findFirst.mockResolvedValue({
          id: 'leave-1',
          employee_id: 'emp-1',
          start_on: new Date('2026-12-01T00:00:00.000Z'),
          status: LeaveRequestStatus.BOOKED,
          leave_type: leaveType,
        });

        await expect(service.cancelLeave('leave-1')).rejects.toMatchObject({
          status: 403,
          response: { code: 'LEAVE_CANCEL_OFFICE_ONLY' },
        });
        expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
      },
    );

    it('rejects when non-admin employee tries to cancel another employee leave', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        role: 'SALES',
      });
      mockIdentityService.resolveMe.mockResolvedValue({ id: 'emp-1' });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        id: 'leave-2',
        employee_id: 'emp-2',
        start_on: new Date('2026-12-01T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
      });

      await expect(service.cancelLeave('leave-2')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    describe('ownership before any return (AUT-2588)', () => {
      type Caller = 'owner' | 'stranger' | 'privileged';
      const STATUSES = Object.values(LeaveRequestStatus);
      const bookingOf = (status: LeaveRequestStatus) => ({
        id: 'leave-1',
        tenant_id: 'tenant-1',
        employee_id: 'emp-owner',
        status,
        leave_type: 'VACATION',
        start_on: new Date('2099-01-05T00:00:00.000Z'),
        end_on: new Date('2099-01-06T00:00:00.000Z'),
        minutes_charged: 100,
        note: 'private note',
        cancel_reason: 'private cancel reason',
        reject_reason: 'private reject reason',
        created_by_user_id: 'u-1',
        createdAt: new Date(),
        updatedAt: new Date(),
        employee: { id: 'emp-owner', name: 'Mitarbeiter', role: 'TECH' },
      });
      const thrownBy = async (): Promise<NotFoundException> => {
        try {
          await service.cancelLeave('leave-1');
        } catch (e) {
          return e as NotFoundException;
        }
        throw new Error('cancelLeave did not throw');
      };
      const arrange = (caller: Caller, status: LeaveRequestStatus) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'fb',
          role: caller === 'privileged' ? 'ADMIN' : 'TECH',
        });
        mockIdentityService.resolveMe.mockResolvedValue({
          id: caller === 'owner' ? 'emp-owner' : 'emp-other',
        });
        mockPrisma.leaveRequest.findFirst.mockResolvedValue(bookingOf(status));
        mockPrisma.leaveRequest.update.mockResolvedValue({
          ...bookingOf(status),
          status: LeaveRequestStatus.CANCELLED,
        });
      };

      describe.each(STATUSES)('status %s', (status) => {
        it.each(['owner', 'privileged'] as Caller[])(
          '%s is served',
          async (caller) => {
            arrange(caller, status);
            const result = await service.cancelLeave('leave-1');
            expect(result.id).toBe('leave-1');
            if (
              status === LeaveRequestStatus.CANCELLED ||
              status === LeaveRequestStatus.REJECTED
            ) {
              expect(result.status).toBe(status);
              expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
            }
          },
        );

        it('stranger gets 404 without booking data', async () => {
          arrange('stranger', status);
          const error: NotFoundException = await thrownBy();
          expect(error).toBeInstanceOf(NotFoundException);
          const body = JSON.stringify(error.getResponse());
          for (const secret of [
            'private note',
            'private cancel reason',
            'private reject reason',
            'Mitarbeiter',
            'emp-owner',
            'employee',
          ]) {
            expect(body).not.toContain(secret);
          }
          expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
        });
      });

      it('unknown id answers exactly like a foreign id', async () => {
        arrange('stranger', LeaveRequestStatus.CANCELLED);
        const foreign = await thrownBy();
        mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
        const unknown = await thrownBy();
        expect(foreign).toBeInstanceOf(NotFoundException);
        expect(unknown.getStatus()).toBe(foreign.getStatus());
        expect(unknown.getResponse()).toEqual(foreign.getResponse());
      });

      it('grants nothing when the membership cannot be resolved, even with an ADMIN session role', async () => {
        arrange('stranger', LeaveRequestStatus.CANCELLED);
        mockTenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'fb',
          role: 'ADMIN',
        });
        const resolver = { resolve: jest.fn().mockResolvedValue(null) };
        const withResolver = new HrLeaveService(
          mockPrisma as any,
          mockTenantContext as any,
          mockIdentityService as any,
          mockWorkdayService as any,
          resolver as any,
        );
        await expect(
          withResolver.cancelLeave('leave-1'),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
      });

      it('decides by permission, not by role name', () => {
        const source = readFileSync(
          join(process.cwd(), 'src/hr/hr-leave.service.ts'),
          'utf8',
        );
        const start = source.indexOf('async cancelLeave(');
        const end = source.indexOf('async listTeamLeave(');
        expect(start).toBeGreaterThan(-1);
        expect(end).toBeGreaterThan(start);
        const body = source.slice(start, end);
        expect(body).toContain("'hr.leave.update'");
        expect(body).not.toMatch(/'(OWNER|ADMIN)'/);
      });
    });
  });

  // ── patchLeaveBalance ─────────────────────────────────────────────────────

  describe('patchLeaveBalance', () => {
    const arrange = (allowance: number, booked: number | null) => {
      mockIdentityService.assertOwnerAdmin.mockReturnValue(undefined);
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
        hired_on: null,
      });
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        id: 'bal-1',
        employee_id: 'emp-1',
        year: 2026,
        allowance_minutes: allowance,
        carryover_minutes: 1000,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.employee.findFirstOrThrow.mockResolvedValue({
        annual_leave_minutes: 12875,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: booked },
      });
    };

    it('locks the employee before reading the default allowance it writes', async () => {
      arrange(15450, 0);
      // A conversion rescaled the default between the first read and the lock.
      mockPrisma.employee.findFirstOrThrow.mockResolvedValue({
        annual_leave_minutes: 6000,
      });

      await service.patchLeaveBalance('emp-1', {
        year: 2026,
        carryoverMinutes: 1000,
      });

      const locked = mockPrisma.employee.updateMany.mock.invocationCallOrder[0];
      for (const next of [
        mockPrisma.employee.findFirstOrThrow,
        mockPrisma.employeeLeaveBalance.upsert,
      ]) {
        expect(locked).toBeLessThan(next.mock.invocationCallOrder[0]);
      }
      expect(
        mockPrisma.employeeLeaveBalance.upsert.mock.calls[0][0].create
          .allowance_minutes,
      ).toBe(6000);
    });

    it('updates balance and writes employee annual_leave_minutes if year is current year', async () => {
      arrange(15450, 2850);

      const result = await service.patchLeaveBalance('emp-1', {
        year: 2026,
        allowanceMinutes: 15450,
        carryoverMinutes: 1000,
      });

      expect(result.allowanceMinutes).toBe(15450);
      expect(result.carryoverMinutes).toBe(1000);
      expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'emp-1', tenant_id: 'tenant-1' },
          data: { annual_leave_minutes: 15450 },
        }),
      );
    });

    it.each([
      [
        'below the booked minutes',
        2000,
        5000,
        -2000,
        ['LEAVE_BALANCE_NEGATIVE'],
      ],
      ['above the booked minutes', 15450, 5000, 11450, []],
      ['exactly the booked minutes', 4000, 5000, 0, []],
    ])(
      'allowance %s: remainingMinutes and warnings',
      async (_name, allowance, booked, remaining, warnings) => {
        arrange(allowance, booked);

        const result = await service.patchLeaveBalance('emp-1', {
          year: 2026,
          allowanceMinutes: allowance,
        });

        expect(result.remainingMinutes).toBe(remaining);
        expect(result.warnings).toEqual(warnings);
        expect(result.allowanceMinutes).toBe(allowance);
      },
    );
  });

  // ── updateLeave ───────────────────────────────────────────────────────────

  describe('updateLeave', () => {
    const baseExisting = {
      id: 'leave-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-1',
      start_on: new Date('2026-09-01T00:00:00.000Z'),
      end_on: new Date('2026-09-05T00:00:00.000Z'),
      status: LeaveRequestStatus.BOOKED,
      leave_type: 'VACATION',
      minutes_charged: 2850,
      note: null,
      created_by_user_id: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      employee: {
        id: 'emp-1',
        name: 'Alice',
        role: 'SALES',
        annual_leave_minutes: 12875,
      },
    };

    it('rejects moving a booking to start before the hire date', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        ...baseExisting,
        employee: {
          ...baseExisting.employee,
          hired_on: new Date('2026-09-01T00:00:00.000Z'),
        },
      });

      await expect(
        service.updateLeave('leave-1', {
          startOn: '2026-08-31',
          endOn: '2026-09-05',
        }),
      ).rejects.toMatchObject({
        response: { code: 'LEAVE_BEFORE_HIRE_DATE', hiredOn: '2026-09-01' },
      });
    });

    it('throws 404 when leave request not found', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);

      await expect(
        service.updateLeave('unknown', {
          startOn: '2026-09-01',
          endOn: '2026-09-05',
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('throws 400 when leave request is cancelled', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        ...baseExisting,
        status: LeaveRequestStatus.CANCELLED,
      });

      await expect(
        service.updateLeave('leave-1', {
          startOn: '2026-09-01',
          endOn: '2026-09-05',
        }),
      ).rejects.toMatchObject({
        response: { code: 'LEAVE_CANCELLED_NOT_EDITABLE' },
      });
    });

    it('throws 400 when updated range spans two calendar years', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(baseExisting);

      const rejection = service.updateLeave('leave-1', {
        startOn: '2026-12-28',
        endOn: '2027-01-04',
      });
      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_SPANS_TWO_YEARS' },
      });
    });

    it('throws 400 when endOn is before startOn', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(baseExisting);

      const rejection = service.updateLeave('leave-1', {
        startOn: '2026-09-10',
        endOn: '2026-09-05',
      });
      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_END_BEFORE_START' },
      });
    });

    it('throws 400 when chargeable minutes are zero', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(baseExisting);
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(0);

      const rejection = service.updateLeave('leave-1', {
        startOn: '2026-09-06',
        endOn: '2026-09-07',
      });
      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_NO_WORKDAYS' },
      });
    });

    it('throws 409 when updated range overlaps another BOOKED request', async () => {
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(baseExisting) // initial lookup
        .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED }) // reload in tx
        .mockResolvedValueOnce({
          id: 'other-booking',
          start_on: new Date('2026-09-01T00:00:00.000Z'),
          end_on: new Date('2026-09-02T00:00:00.000Z'),
        }); // overlap check
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);

      const rejection = service.updateLeave('leave-1', {
        startOn: '2026-09-08',
        endOn: '2026-09-12',
      });
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: {
          code: 'LEAVE_OVERLAP',
          startOn: '2026-09-01',
          endOn: '2026-09-02',
        },
      });
      expect(mockPrisma.leaveRequest.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
            id: { not: 'leave-1' },
          }),
        }),
      );
    });

    it('throws 409 when updated minutes would exceed remaining balance', async () => {
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(baseExisting)
        .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
        .mockResolvedValueOnce(null); // no overlap
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(10300);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 5150 },
      });

      const rejection = service.updateLeave('leave-1', {
        startOn: '2026-09-01',
        endOn: '2026-09-30',
      });
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: {
          code: 'LEAVE_INSUFFICIENT_BALANCE',
          requestedHours: '171.7',
          remainingHours: '128.8',
        },
      });
    });

    it('successfully updates leave and returns updated DTO', async () => {
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(baseExisting)
        .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
        .mockResolvedValueOnce(null); // no overlap
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 0 },
      });
      mockPrisma.leaveRequest.update.mockResolvedValue({
        id: 'leave-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-09-08T00:00:00.000Z'),
        end_on: new Date('2026-09-12T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: 'VACATION',
        minutes_charged: 2850,
        note: 'Updated note',
        created_by_user_id: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        employee: { id: 'emp-1', name: 'Alice', role: 'SALES' },
      });

      const result = await service.updateLeave('leave-1', {
        startOn: '2026-09-08',
        endOn: '2026-09-12',
        note: 'Updated note',
      });

      expect(result.id).toBe('leave-1');
      expect(result.startOn).toBe('2026-09-08');
      expect(result.minutesCharged).toBe(2850);
      expect(result.note).toBe('Updated note');
    });

    it('re-validates the transition under the lock and rejects a parallel cancel', async () => {
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(baseExisting)
        .mockResolvedValueOnce({ status: LeaveRequestStatus.CANCELLED });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);

      await expect(
        service.updateLeave('leave-1', {
          startOn: '2026-09-08',
          endOn: '2026-09-12',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
    });

    it('runs lock, checks and update on the same transaction client', async () => {
      mockPrisma.leaveRequest.findFirst.mockResolvedValueOnce(baseExisting);
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(2850);
      const order: string[] = [];
      const tx = {
        employee: {
          updateMany: jest.fn(() => {
            order.push('lock');
            return Promise.resolve({ count: 1 });
          }),
        },
        employeeLeaveBalance: {
          upsert: jest.fn(() => {
            order.push('balance');
            return Promise.resolve({
              allowance_minutes: 12875,
              carryover_minutes: 0,
            });
          }),
        },
        leaveRequest: {
          findFirst: jest
            .fn()
            .mockImplementationOnce(() => {
              order.push('reload');
              return Promise.resolve({ status: LeaveRequestStatus.BOOKED });
            })
            .mockImplementationOnce(() => {
              order.push('overlap');
              return Promise.resolve(null);
            }),
          aggregate: jest.fn(() => {
            order.push('aggregate');
            return Promise.resolve({ _sum: { minutes_charged: 0 } });
          }),
          update: jest.fn(() => {
            order.push('update');
            return Promise.resolve({
              ...baseExisting,
              start_on: new Date('2026-09-08T00:00:00.000Z'),
              end_on: new Date('2026-09-12T00:00:00.000Z'),
            });
          }),
        },
        leaveNotice: {
          create: jest.fn().mockResolvedValue({ id: 'notice-1' }),
        },
        notificationOutbox: {
          createMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      mockPrisma.$transaction.mockImplementationOnce(
        (cb: (t: unknown) => unknown) => cb(tx),
      );

      await service.updateLeave('leave-1', {
        startOn: '2026-09-08',
        endOn: '2026-09-12',
      });

      expect(order).toEqual([
        'lock',
        'reload',
        'overlap',
        'balance',
        'aggregate',
        'update',
      ]);
      expect(mockPrisma.leaveRequest.aggregate).not.toHaveBeenCalled();
      expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
      expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
    });
    describe('type and day part (AUT-3104)', () => {
      const singleDay = {
        ...baseExisting,
        start_on: new Date('2026-09-01T00:00:00.000Z'),
        end_on: new Date('2026-09-01T00:00:00.000Z'),
        day_part: 'MORNING',
        minutes_charged: 255,
      };

      const arrange = (existing: object) => {
        mockPrisma.leaveRequest.findFirst
          .mockReset()
          .mockResolvedValueOnce(existing)
          .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
          .mockResolvedValueOnce(null);
        mockWorkdayService.countChargeableMinutes.mockResolvedValue(510);
        mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
          allowance_minutes: 12875,
          carryover_minutes: 0,
        });
        mockPrisma.leaveRequest.aggregate.mockResolvedValue({
          _sum: { minutes_charged: 0 },
        });
        mockPrisma.leaveRequest.update.mockResolvedValue(baseExisting);
      };

      const savedData = () =>
        mockPrisma.leaveRequest.update.mock.calls[0][0].data;

      it('changes vacation to sick leave without a balance check, scoped to the tenant', async () => {
        arrange(baseExisting);

        await service.updateLeave('leave-1', { leaveType: 'SICK' });

        expect(mockPrisma.leaveRequest.update).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id_id: { tenant_id: 'tenant-1', id: 'leave-1' } },
          }),
        );
        expect(savedData()).toMatchObject({ leave_type: 'SICK' });
        expect(mockPrisma.employeeLeaveBalance.upsert).not.toHaveBeenCalled();
      });

      it('checks the balance when sick leave becomes vacation', async () => {
        arrange({ ...baseExisting, leave_type: 'SICK' });
        mockPrisma.leaveRequest.aggregate.mockResolvedValue({
          _sum: { minutes_charged: 12875 },
        });

        await expect(
          service.updateLeave('leave-1', { leaveType: 'VACATION' }),
        ).rejects.toMatchObject({
          response: { code: 'LEAVE_INSUFFICIENT_BALANCE' },
        });
        expect(mockPrisma.leaveRequest.update).not.toHaveBeenCalled();
      });

      it('AUT-3088: ignores the counterpart in the overlap check only while the type stays', async () => {
        const overlapWhere = async (dto: object) => {
          arrange({ ...baseExisting, leave_type: 'SICK' });
          await service.updateLeave('leave-1', dto);
          return mockPrisma.leaveRequest.findFirst.mock.calls[2][0].where;
        };

        expect(await overlapWhere({ note: 'x' })).toMatchObject({
          NOT: { leave_type: 'VACATION' },
        });
        expect(
          await overlapWhere({ leaveType: 'VACATION' }),
        ).not.toHaveProperty('NOT');
      });

      it('changes the day part of a single-day booking and recharges it', async () => {
        arrange(singleDay);

        await service.updateLeave('leave-1', { dayPart: 'FULL' });

        expect(savedData()).toMatchObject({
          day_part: 'FULL',
          minutes_charged: 510,
          leave_type: 'VACATION',
        });
      });

      it('keeps the half day when only the note changes', async () => {
        arrange(singleDay);

        await service.updateLeave('leave-1', { note: 'x' });

        expect(savedData()).toMatchObject({
          day_part: 'MORNING',
          minutes_charged: 255,
        });
      });

      it('charges full days when the range covers more than one day', async () => {
        arrange(singleDay);

        await service.updateLeave('leave-1', {
          endOn: '2026-09-02',
          dayPart: 'AFTERNOON',
        });

        expect(savedData()).toMatchObject({
          day_part: 'FULL',
          minutes_charged: 510,
        });
      });
    });
  });

  // ── validateDateRange (via public surface) ────────────────────────────────

  describe('validateDateRange (via createMyLeave)', () => {
    it('accepts same-day leave (startOn === endOn)', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue({
        userId: 'fb-user-1',
        email: 'test@example.com',
        role: 'ADMIN',
      });
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(570);
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 0 },
      });
      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.leaveRequest.create.mockResolvedValue({
        id: 'leave-same',
        employee_id: 'emp-1',
        start_on: new Date('2026-07-14T00:00:00.000Z'),
        end_on: new Date('2026-07-14T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: 'VACATION',
        minutes_charged: 570,
        note: null,
        created_by_user_id: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.createMyLeave({
        startOn: '2026-07-14',
        endOn: '2026-07-14',
      });
      expect(result.minutesCharged).toBe(570);
    });
  });
  describe('half day (AUT-1436)', () => {
    beforeEach(() => {
      mockIdentityService.resolveMe.mockResolvedValue({
        id: 'emp-1',
        annual_leave_minutes: 12875,
      });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
        allowance_minutes: 12875,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.aggregate.mockResolvedValue({
        _sum: { minutes_charged: 0 },
      });
      mockPrisma.leaveRequest.create.mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            id: 'leave-1',
            employee_id: 'emp-1',
            status: LeaveRequestStatus.BOOKED,
            note: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...data,
          }),
      );
      mockWorkdayService.countChargeableMinutes.mockResolvedValue(510);
    });

    it('charges half the day for a single-day morning booking', async () => {
      const result = await service.createMyLeave({
        startOn: '2026-12-24',
        endOn: '2026-12-24',
        dayPart: 'MORNING',
      });

      expect(result.minutesCharged).toBe(255);
      expect(result.dayPart).toBe('MORNING');
      expect(
        mockPrisma.leaveRequest.create.mock.calls[0][0].data,
      ).toMatchObject({ minutes_charged: 255, day_part: 'MORNING' });
    });

    it('charges the full day when no part is given', async () => {
      const result = await service.createMyLeave({
        startOn: '2026-12-24',
        endOn: '2026-12-24',
      });

      expect(result.minutesCharged).toBe(510);
      expect(result.dayPart).toBe('FULL');
    });

    it('ignores the day part for a multi-day range', async () => {
      const result = await service.createMyLeave({
        startOn: '2026-12-28',
        endOn: '2026-12-30',
        dayPart: 'AFTERNOON',
      });

      expect(result.minutesCharged).toBe(510);
      expect(result.dayPart).toBe('FULL');
    });

    it('previews half the day for an afternoon booking', async () => {
      mockWorkdayService.countChargeable.mockResolvedValue({
        minutes: 510,
        workdays: 1,
      });
      mockPrisma.employeeLeaveBalance.findFirst = jest
        .fn()
        .mockResolvedValue(null);

      const preview = await service.previewLeave({
        startOn: '2026-12-24',
        endOn: '2026-12-24',
        dayPart: 'AFTERNOON',
      });

      expect(preview.minutesCharged).toBe(255);
    });
  });

  describe('per-site opening hours parity across preview, create, and update (AUT-3082)', () => {
    it.each(['preview', 'create', 'update'] as const)(
      '%s charges 5 workdays (2700 min) for Graz employee when Wien (MAIN) is closed on Wednesday',
      async (operation) => {
        const hoursForSite = (siteId: string, closedWeekdays: number[]) =>
          [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            id: `${siteId}-${weekday}`,
            tenant_id: 'tenant-1',
            site_id: siteId,
            weekday,
            is_closed: closedWeekdays.includes(weekday),
            open_time: '08:00',
            close_time: '17:00',
            break_start: null,
            break_end: null,
          }));
        const wienHours = hoursForSite('site-wien', [3, 6, 7]);
        const grazHours = hoursForSite('site-graz', [6, 7]);
        const grazSchedule = {
          employee_id: 'emp-graz',
          site_id: 'site-graz',
          effective_from: new Date('2026-01-01T00:00:00.000Z'),
          days: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
            weekday,
            is_working: weekday <= 5,
            start_time: '08:00',
            end_time: '17:30',
            break_minutes: 30,
          })),
        };

        const existingLeave = {
          id: 'leave-graz',
          tenant_id: 'tenant-1',
          employee_id: 'emp-graz',
          leave_type: 'VACATION',
          status: LeaveRequestStatus.BOOKED,
          start_on: new Date('2027-04-12T00:00:00.000Z'),
          end_on: new Date('2027-04-16T00:00:00.000Z'),
          minutes_charged: 2700,
          day_part: 'FULL',
          note: null,
          created_at: new Date('2026-12-01T00:00:00.000Z'),
          employee: {
            id: 'emp-graz',
            name: 'Stefan Wallner',
            hired_on: null,
            annual_leave_minutes: 15000,
          },
        };

        const realPrisma = {
          site: { findFirst: jest.fn().mockResolvedValue(null) },
          employee: {
            findFirst: jest.fn().mockResolvedValue(existingLeave.employee),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          employeeLeaveBalance: {
            findFirst: jest.fn().mockResolvedValue(null),
            upsert: jest.fn().mockResolvedValue({
              id: 'bal-1',
              allowance_minutes: 15000,
              carryover_minutes: 0,
            }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          employeeWorkSchedule: {
            findMany: jest.fn().mockResolvedValue([grazSchedule]),
          },
          workshopOpeningHour: {
            findMany: jest.fn().mockResolvedValue(grazHours),
          },
          workshopHoliday: {
            findMany: jest.fn().mockResolvedValue([]),
          },
          leaveRequest: {
            findFirst: jest
              .fn()
              .mockResolvedValueOnce(
                operation === 'update' ? existingLeave : null,
              )
              .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
              .mockResolvedValue(null),
            findMany: jest.fn().mockResolvedValue([]),
            aggregate: jest
              .fn()
              .mockResolvedValue({ _sum: { minutes_charged: 0 } }),
            create: jest
              .fn()
              .mockImplementation(
                ({ data }: { data: Record<string, unknown> }) => ({
                  ...existingLeave,
                  ...data,
                }),
              ),
            update: jest
              .fn()
              .mockImplementation(
                ({ data }: { data: Record<string, unknown> }) => ({
                  ...existingLeave,
                  ...data,
                }),
              ),
          },
          leaveNotice: {
            create: jest.fn().mockResolvedValue({ id: 'notice-1' }),
          },
          notificationOutbox: {
            createMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          tenant: {
            findUnique: jest
              .fn()
              .mockResolvedValue({ leave_requires_approval: false }),
          },
          user: {
            findFirst: jest.fn().mockResolvedValue({ id: 'pg-user-1' }),
          },
          $transaction: jest.fn((cb: (tx: unknown) => unknown): unknown =>
            cb(realPrisma),
          ),
        };

        const realWorkday = new HrWorkdayService(
          realPrisma as never,
          {
            readSettings: jest.fn().mockResolvedValue({
              timezone: 'Europe/Vienna',
              openingHours: wienHours,
            }),
          } as never,
          {} as never,
        );

        const realLeaveService = new HrLeaveService(
          realPrisma as never,
          mockTenantContext as never,
          mockIdentityService as never,
          realWorkday,
        );

        if (operation === 'preview') {
          const preview = await realLeaveService.previewLeave({
            employeeId: 'emp-graz',
            startOn: '2027-04-12',
            endOn: '2027-04-16',
          });
          expect(preview.workdays).toBe(5);
          expect(preview.minutesCharged).toBe(5 * 540);
          return;
        }

        if (operation === 'create') {
          const created = await realLeaveService.createEmployeeLeave({
            employeeId: 'emp-graz',
            startOn: '2027-04-12',
            endOn: '2027-04-16',
          });
          expect(created.minutesCharged).toBe(5 * 540);
          return;
        }

        const updated = await realLeaveService.updateLeave('leave-graz', {
          startOn: '2027-04-12',
          endOn: '2027-04-16',
        });
        expect(updated.minutesCharged).toBe(5 * 540);
      },
    );
  });

  describe('site scoping for team and pending leave (S22)', () => {
    function buildScopedService() {
      const prisma = {
        employee: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'emp-wien' }, { id: 'emp-graz' }]),
        },
        employeeWorkSchedule: {
          findMany: jest.fn().mockResolvedValue([
            {
              employee_id: 'emp-wien',
              site_id: 'site-wien',
              effective_from: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
              employee_id: 'emp-graz',
              site_id: 'site-graz',
              effective_from: new Date('2026-01-01T00:00:00.000Z'),
            },
          ]),
        },
        leaveRequest: {
          findMany: jest.fn().mockResolvedValue([]),
        },
      };
      const tenantContext = {
        getTenantId: jest.fn().mockResolvedValue('tenant-1'),
        getAuthenticatedUser: jest.fn().mockReturnValue({ role: 'ADMIN' }),
      };
      const identityService = {
        assertOwnerAdmin: jest.fn(),
        resolveMe: jest.fn().mockResolvedValue({ id: 'emp-wien' }),
      };
      const siteContext = {
        listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-wien']),
      };
      const scoped = new HrLeaveService(
        prisma as never,
        tenantContext as never,
        identityService as never,
        mockWorkdayService as never,
        undefined,
        siteContext as never,
      );
      return { prisma, scoped };
    }

    it('restricts listTeamLeave to employees at authorized sites', async () => {
      const { prisma, scoped } = buildScopedService();

      await scoped.listTeamLeave({
        from: '2026-09-01',
        to: '2026-09-30',
      });

      expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            employee_id: { in: ['emp-wien'] },
          }),
        }),
      );
    });

    it('restricts listPendingLeave to employees at authorized sites', async () => {
      const { prisma, scoped } = buildScopedService();

      await scoped.listPendingLeave();

      expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            status: LeaveRequestStatus.REQUESTED,
            employee_id: { in: ['emp-wien'] },
          }),
        }),
      );
    });
  });
});
