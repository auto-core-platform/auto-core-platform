import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  LeaveNoticeKind,
  LeaveNoticeScope,
  LeaveRequestStatus,
  NotificationEventType,
} from '@prisma/client';
import { HrLeaveService } from './hr-leave.service.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

describe('HrLeaveService approval (AUT-1425)', () => {
  let service: HrLeaveService;
  const mockPrisma = {
    employee: { findFirst: jest.fn(), updateMany: jest.fn() },
    employeeLeaveReminder: { findFirst: jest.fn() },
    employeeLeaveBalance: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
    },
    leaveRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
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
    tenant: { findUnique: jest.fn(), update: jest.fn() },
    $transaction: jest.fn((cb: (tx: unknown) => unknown): unknown =>
      cb(mockPrisma),
    ),
  };
  const mockTenantContext = {
    getTenantId: jest.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: jest.fn(),
  };
  const mockIdentity = { resolveMe: jest.fn(), assertOwnerAdmin: jest.fn() };
  const mockWorkday = {
    loadTenantCalendar: jest.fn().mockResolvedValue({
      timezone: 'Europe/Vienna',
      openingHours: [],
      holidays: [],
    }),
    countChargeableMinutes: jest.fn(),
  };
  const sales = { userId: 'fb-2', email: 's@example.com', role: 'SALES' };
  const admin = { userId: 'fb-1', email: 'a@example.com', role: 'ADMIN' };
  const row = (
    status: LeaveRequestStatus,
    overrides: Record<string, unknown> = {},
  ) => ({
    id: 'leave-1',
    tenant_id: 'tenant-1',
    employee_id: 'emp-1',
    start_on: new Date('2099-12-09T00:00:00.000Z'),
    end_on: new Date('2099-12-11T00:00:00.000Z'),
    status,
    leave_type: 'VACATION' as const,
    minutes_charged: 1440,
    day_part: 'FULL' as const,
    note: null,
    cancel_reason: null,
    reject_reason: null,
    created_by_user_id: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    employee: {
      id: 'emp-1',
      user_id: 'user-emp',
      name: 'Max',
      role: 'SALES',
      annual_leave_minutes: 12000,
      hired_on: null,
    },
    ...overrides,
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.leaveNotice.create.mockResolvedValue({ id: 'notice-1' });
    mockPrisma.notificationOutbox.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.employeeLeaveBalance.upsert.mockResolvedValue({
      allowance_minutes: 12000,
      carryover_minutes: 0,
    });
    mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
    mockPrisma.leaveRequest.aggregate.mockResolvedValue({
      _sum: { minutes_charged: 0 },
    });
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'pg-user' });
    mockPrisma.leaveRequest.create.mockImplementation(
      ({ data }: { data: { status: LeaveRequestStatus } }) =>
        Promise.resolve(row(data.status)),
    );
    mockIdentity.resolveMe.mockResolvedValue({
      id: 'emp-1',
      annual_leave_minutes: 12000,
      hired_on: null,
    });
    mockWorkday.countChargeableMinutes.mockResolvedValue(1440);
    mockTenantContext.getAuthenticatedUser.mockReturnValue(sales);
    service = new HrLeaveService(
      mockPrisma as any,
      mockTenantContext as any,
      mockIdentity as any,
      mockWorkday as any,
      allSitesScope() as never,
    );
  });

  describe('createMyLeave', () => {
    it('creates REQUESTED and records LEAVE_REQUEST_CREATED outbox row when the tenant requires approval', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: true,
      });
      const result = await service.createMyLeave({
        startOn: '2099-12-09',
        endOn: '2099-12-11',
      });
      expect(result.status).toBe('REQUESTED');
      expect(mockPrisma.leaveRequest.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'REQUESTED' }),
        }),
      );
      expect(mockPrisma.notificationOutbox.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            event_type: NotificationEventType.LEAVE_REQUEST_CREATED,
            source_entity_id: 'leave-1',
            idempotency_key: 'LEAVE_REQUEST_CREATED:leave-1:managers:IN_APP',
          }),
        ],
        skipDuplicates: true,
      });
    });

    it('creates BOOKED by default (setting off) without REQUESTED outbox row', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: false,
      });
      const result = await service.createMyLeave({
        startOn: '2099-12-09',
        endOn: '2099-12-11',
      });
      expect(result.status).toBe('BOOKED');
      expect(mockPrisma.notificationOutbox.createMany).not.toHaveBeenCalled();
    });

    it('books an ADMIN directly even when approval is required', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: true,
      });
      const result = await service.createMyLeave({
        startOn: '2099-12-09',
        endOn: '2099-12-11',
      });
      expect(result.status).toBe('BOOKED');
    });

    it('counts open requests for overlap and balance', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: true,
      });
      await service.createMyLeave({
        startOn: '2099-12-09',
        endOn: '2099-12-11',
      });
      const overlapWhere = mockPrisma.leaveRequest.findFirst.mock.calls[0][0];
      expect(overlapWhere.where.status).toEqual({
        in: ['BOOKED', 'REQUESTED'],
      });
      const sumWhere = mockPrisma.leaveRequest.aggregate.mock.calls[0][0];
      expect(sumWhere.where.status).toEqual({ in: ['BOOKED', 'REQUESTED'] });
      expect(sumWhere.where.tenant_id).toBe('tenant-1');
    });
  });

  describe('getMyLeave', () => {
    it('reserves open requests as pending minutes', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: true,
      });
      mockPrisma.employeeLeaveBalance.findFirst.mockResolvedValue({
        allowance_minutes: 12000,
        carryover_minutes: 0,
      });
      mockPrisma.leaveRequest.findMany.mockResolvedValue([
        { ...row('BOOKED'), minutes_charged: 1000 },
        { ...row('REQUESTED'), minutes_charged: 500 },
        { ...row('REJECTED'), minutes_charged: 700 },
      ]);
      const result = await service.getMyLeave(2099);
      expect(result.pendingMinutes).toBe(500);
      expect(result.remainingMinutes).toBe(12000 - 1000 - 500);
      expect(result.requiresApproval).toBe(true);
    });
  });

  describe('decisions', () => {
    it('lists only open requests of the tenant (admin)', async () => {
      mockPrisma.leaveRequest.findMany.mockResolvedValue([row('REQUESTED')]);
      const result = await service.listPendingLeave();
      expect(mockIdentity.assertOwnerAdmin).toHaveBeenCalled();
      expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: 'tenant-1', status: 'REQUESTED' },
        }),
      );
      expect(result).toHaveLength(1);
    });

    it('approves an open request to BOOKED', async () => {
      mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(row('BOOKED'));
      const result = await service.approveLeave('leave-1');
      expect(mockPrisma.leaveRequest.updateMany).toHaveBeenCalledWith({
        where: { id: 'leave-1', tenant_id: 'tenant-1', status: 'REQUESTED' },
        data: expect.objectContaining({
          status: 'BOOKED',
          decided_by_user_id: 'pg-user',
        }),
      });
      expect(result.status).toBe('BOOKED');
    });

    it('rejects with reason and stores it', async () => {
      mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue({
        ...row('REJECTED'),
        reject_reason: 'Besetzung',
      });
      const result = await service.rejectLeave('leave-1', {
        reason: '  Besetzung ',
      });
      expect(mockPrisma.leaveRequest.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: 'REJECTED',
            reject_reason: 'Besetzung',
          }),
        }),
      );
      expect(result.rejectReason).toBe('Besetzung');
    });

    it('requires a reason to reject (400 LEAVE_REJECT_REASON_REQUIRED)', async () => {
      const rejection = service.rejectLeave('leave-1', { reason: '   ' });
      await expect(rejection).rejects.toBeInstanceOf(BadRequestException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_REJECT_REASON_REQUIRED' },
      });
      expect(mockPrisma.leaveRequest.updateMany).not.toHaveBeenCalled();
    });

    it('answers 409 LEAVE_NOT_PENDING when already decided', async () => {
      mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(row('BOOKED'));
      const rejection = service.approveLeave('leave-1');
      await expect(rejection).rejects.toBeInstanceOf(ConflictException);
      await expect(rejection).rejects.toMatchObject({
        response: { code: 'LEAVE_NOT_PENDING' },
      });
    });

    it('answers 404 for an unknown or foreign-tenant request', async () => {
      mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.leaveRequest.findFirst.mockResolvedValue(null);
      await expect(service.approveLeave('leave-x')).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it.each([
      'approveLeave',
      'listPendingLeave',
      'listManagerLeaveNotices',
      'markManagerLeaveNoticeRead',
    ] as const)('%s is OWNER/ADMIN only (403 for others)', async (method) => {
      mockIdentity.assertOwnerAdmin.mockImplementation(() => {
        throw new ForbiddenException();
      });
      await expect(
        (service[method] as (id: string) => Promise<unknown>)('leave-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrisma.leaveRequest.updateMany).not.toHaveBeenCalled();
      expect(mockPrisma.leaveNotice.findMany).not.toHaveBeenCalled();
      expect(mockPrisma.leaveNotice.updateMany).not.toHaveBeenCalled();
      mockIdentity.assertOwnerAdmin.mockReset();
    });

    it('reject and settings update are OWNER/ADMIN only', async () => {
      mockIdentity.assertOwnerAdmin.mockImplementation(() => {
        throw new ForbiddenException();
      });
      await expect(
        service.rejectLeave('leave-1', { reason: 'x' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.updateLeaveSettings({ requiresApproval: true }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mockPrisma.tenant.update).not.toHaveBeenCalled();
      mockIdentity.assertOwnerAdmin.mockReset();
    });
  });

  describe('settings', () => {
    it('persists the tenant flag', async () => {
      mockPrisma.tenant.update.mockResolvedValue({
        leave_requires_approval: true,
      });
      await expect(
        service.updateLeaveSettings({ requiresApproval: true }),
      ).resolves.toEqual({ requiresApproval: true });
      expect(mockPrisma.tenant.update).toHaveBeenCalledWith({
        where: { id: 'tenant-1' },
        data: { leave_requires_approval: true },
        select: { leave_requires_approval: true },
      });
    });

    it('defaults to off', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue(null);
      await expect(service.getLeaveSettings()).resolves.toEqual({
        requiresApproval: false,
      });
    });
  });

  describe('leave notices (AUT-3086)', () => {
    it.each([
      {
        label: 'approveLeave records EMPLOYEE APPROVED notice',
        run: async () => {
          mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
          mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
          mockPrisma.leaveRequest.findFirst.mockResolvedValue(
            row(LeaveRequestStatus.BOOKED),
          );
          await service.approveLeave('leave-1');
        },
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.APPROVED,
        reason: null,
        eventType: NotificationEventType.LEAVE_REQUEST_DECIDED,
      },
      {
        label: 'rejectLeave records EMPLOYEE REJECTED notice with reason',
        run: async () => {
          mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
          mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
          mockPrisma.leaveRequest.findFirst.mockResolvedValue(
            row(LeaveRequestStatus.REJECTED, { reject_reason: 'Hochsaison' }),
          );
          await service.rejectLeave('leave-1', { reason: 'Hochsaison' });
        },
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.REJECTED,
        reason: 'Hochsaison',
        eventType: NotificationEventType.LEAVE_REQUEST_DECIDED,
      },
      {
        label:
          'cancelLeave by office records EMPLOYEE CANCELLED_BY_OFFICE notice',
        run: async () => {
          mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
          const booking = row(LeaveRequestStatus.BOOKED, {
            cancel_reason: 'Betriebsurlaub verschoben',
          });
          mockPrisma.leaveRequest.findFirst.mockResolvedValue(booking);
          mockPrisma.leaveRequest.update.mockResolvedValue({
            ...booking,
            status: LeaveRequestStatus.CANCELLED,
          });
          await service.cancelLeave('leave-1', {
            reason: 'Betriebsurlaub verschoben',
          });
        },
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.CANCELLED_BY_OFFICE,
        reason: 'Betriebsurlaub verschoben',
        eventType: NotificationEventType.LEAVE_REQUEST_CANCELLED,
      },
      {
        label:
          'cancelLeave by employee records MANAGER CANCELLED_BY_EMPLOYEE notice',
        run: async () => {
          mockTenantContext.getAuthenticatedUser.mockReturnValue({
            userId: 'fb-mech',
            email: 'm@example.com',
            role: 'TECH',
          });
          mockIdentity.resolveMe.mockResolvedValue({ id: 'emp-1' });
          const booking = row(LeaveRequestStatus.BOOKED, {
            cancel_reason: 'Plan geändert',
          });
          mockPrisma.leaveRequest.findFirst.mockResolvedValue(booking);
          mockPrisma.leaveRequest.update.mockResolvedValue({
            ...booking,
            status: LeaveRequestStatus.CANCELLED,
          });
          await service.cancelLeave('leave-1', { reason: 'Plan geändert' });
        },
        scope: LeaveNoticeScope.MANAGER,
        kind: LeaveNoticeKind.CANCELLED_BY_EMPLOYEE,
        reason: 'Plan geändert',
        eventType: NotificationEventType.LEAVE_REQUEST_CANCELLED,
      },
    ])('$label', async ({ run, scope, kind, reason, eventType }) => {
      await run();
      expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          leave_request_id: 'leave-1',
          employee_id: 'emp-1',
          scope,
          kind,
          reason,
        }),
      });
      expect(mockPrisma.notificationOutbox.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            event_type: eventType,
            source_entity_id: 'leave-1',
          }),
        ],
        skipDuplicates: true,
      });
    });

    it('records UPDATED LeaveNotice and LEAVE_REQUEST_UPDATED outbox row on office updateLeave', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
      mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-admin' });
      const existing = row(LeaveRequestStatus.BOOKED);
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
        .mockResolvedValueOnce(null);
      mockPrisma.leaveRequest.update.mockResolvedValue({
        ...existing,
        start_on: new Date('2099-12-10T00:00:00.000Z'),
        end_on: new Date('2099-12-12T00:00:00.000Z'),
      });

      await service.updateLeave('leave-1', {
        startOn: '2099-12-10',
        endOn: '2099-12-12',
      });

      expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: 'tenant-1',
          leave_request_id: 'leave-1',
          employee_id: 'emp-1',
          scope: LeaveNoticeScope.EMPLOYEE,
          kind: LeaveNoticeKind.UPDATED,
          reason: null,
        }),
      });
      expect(mockPrisma.notificationOutbox.createMany).toHaveBeenCalledWith({
        data: [
          expect.objectContaining({
            tenant_id: 'tenant-1',
            event_type: NotificationEventType.LEAVE_REQUEST_UPDATED,
            source_entity_id: 'leave-1',
          }),
        ],
        skipDuplicates: true,
      });
    });

    it('does not record a LeaveNotice when an employee edits their own leave', async () => {
      mockTenantContext.getAuthenticatedUser.mockReturnValue(admin);
      mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-emp' });
      const existing = row(LeaveRequestStatus.BOOKED);
      mockPrisma.leaveRequest.findFirst
        .mockResolvedValueOnce(existing)
        .mockResolvedValueOnce({ status: LeaveRequestStatus.BOOKED })
        .mockResolvedValueOnce(null);
      mockPrisma.leaveRequest.update.mockResolvedValue(existing);

      await service.updateLeave('leave-1', {
        startOn: '2099-12-10',
        endOn: '2099-12-12',
      });

      expect(mockPrisma.leaveNotice.create).not.toHaveBeenCalled();
      expect(mockPrisma.notificationOutbox.createMany).not.toHaveBeenCalled();
    });

    it('scopes listMyLeaveNotices and markMyLeaveNoticeRead to tenant_id and me.id', async () => {
      mockIdentity.resolveMe.mockResolvedValue({ id: 'emp-1' });
      mockPrisma.leaveNotice.findMany.mockResolvedValue([
        {
          id: 'notice-1',
          tenant_id: 'tenant-1',
          leave_request_id: 'leave-1',
          employee_id: 'emp-1',
          scope: LeaveNoticeScope.EMPLOYEE,
          kind: LeaveNoticeKind.APPROVED,
          start_on: new Date('2099-12-09T00:00:00.000Z'),
          end_on: new Date('2099-12-11T00:00:00.000Z'),
          reason: null,
          read_at: null,
          createdAt: new Date('2099-12-01T10:00:00.000Z'),
        },
      ]);

      const result = await service.listMyLeaveNotices();
      expect(result).toHaveLength(1);
      expect(mockPrisma.leaveNotice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            employee_id: 'emp-1',
            scope: LeaveNoticeScope.EMPLOYEE,
            read_at: null,
          },
        }),
      );

      mockPrisma.leaveNotice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.leaveNotice.findFirst.mockResolvedValue(null);
      await expect(
        service.markMyLeaveNoticeRead('foreign-id'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('scopes listManagerLeaveNotices and markManagerLeaveNoticeRead to tenant_id and MANAGER scope', async () => {
      mockPrisma.leaveNotice.findMany.mockResolvedValue([]);
      await service.listManagerLeaveNotices();
      expect(mockPrisma.leaveNotice.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: 'tenant-1',
            scope: LeaveNoticeScope.MANAGER,
            read_at: null,
          },
        }),
      );

      mockPrisma.leaveNotice.updateMany.mockResolvedValue({ count: 0 });
      mockPrisma.leaveNotice.findFirst.mockResolvedValue(null);
      await expect(
        service.markManagerLeaveNoticeRead('foreign-id'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
