import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
  LeaveNoticeKind,
  LeaveNoticeScope,
  LeaveRequestStatus,
  NotificationEventType,
} from '@prisma/client';
import { HrLeaveService } from './hr-leave.service.js';

describe('HrLeaveService leave notices (AUT-3086)', () => {
  let service: HrLeaveService;
  const mockPrisma = {
    employee: { findFirst: jest.fn(), updateMany: jest.fn() },
    employeeLeaveBalance: { findFirst: jest.fn(), upsert: jest.fn() },
    leaveRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      aggregate: jest.fn(),
    },
    leaveNotice: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
    },
    notificationOutbox: {
      createMany: jest.fn(),
    },
    user: { findFirst: jest.fn() },
    tenant: { findUnique: jest.fn() },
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
    countChargeableMinutes: jest.fn().mockResolvedValue(480),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.leaveNotice.create.mockResolvedValue({ id: 'notice-1' });
    mockPrisma.notificationOutbox.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.user.findFirst.mockResolvedValue({ id: 'user-admin' });
    mockPrisma.tenant.findUnique.mockResolvedValue({
      leave_requires_approval: true,
    });
    service = new HrLeaveService(
      mockPrisma as never,
      mockTenantContext as never,
      mockIdentity as never,
      mockWorkday as never,
    );
  });

  it('records APPROVED LeaveNotice and LEAVE_REQUEST_DECIDED outbox row on approveLeave', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-admin',
      role: 'ADMIN',
    });
    mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.leaveRequest.findFirst.mockResolvedValue({
      id: 'leave-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-mech',
      start_on: new Date('2099-07-01T00:00:00.000Z'),
      end_on: new Date('2099-07-03T00:00:00.000Z'),
      status: LeaveRequestStatus.BOOKED,
      leave_type: 'VACATION',
      minutes_charged: 1440,
      day_part: 'FULL',
      note: null,
      cancel_reason: null,
      reject_reason: null,
      created_by_user_id: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      employee: { id: 'emp-mech', name: 'Lukas', role: 'MECHANIC' },
    });

    await service.approveLeave('leave-1');

    expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        leave_request_id: 'leave-1',
        employee_id: 'emp-mech',
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.APPROVED,
        reason: null,
      }),
    });
    expect(mockPrisma.notificationOutbox.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          tenant_id: 'tenant-1',
          event_type: NotificationEventType.LEAVE_REQUEST_DECIDED,
          source_entity_id: 'leave-1',
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('records REJECTED LeaveNotice with reason on rejectLeave', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-admin',
      role: 'ADMIN',
    });
    mockPrisma.leaveRequest.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.leaveRequest.findFirst.mockResolvedValue({
      id: 'leave-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-mech',
      start_on: new Date('2099-07-01T00:00:00.000Z'),
      end_on: new Date('2099-07-03T00:00:00.000Z'),
      status: LeaveRequestStatus.REJECTED,
      leave_type: 'VACATION',
      minutes_charged: 1440,
      day_part: 'FULL',
      note: null,
      cancel_reason: null,
      reject_reason: 'Hochsaison',
      created_by_user_id: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      employee: { id: 'emp-mech', name: 'Lukas', role: 'MECHANIC' },
    });

    await service.rejectLeave('leave-1', { reason: 'Hochsaison' });

    expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.REJECTED,
        reason: 'Hochsaison',
      }),
    });
  });

  it('records MANAGER LeaveNotice when employee cancels BOOKED leave', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-mech',
      role: 'TECH',
    });
    mockIdentity.resolveMe.mockResolvedValue({ id: 'emp-mech' });
    const booking = {
      id: 'leave-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-mech',
      start_on: new Date('2099-07-01T00:00:00.000Z'),
      end_on: new Date('2099-07-03T00:00:00.000Z'),
      status: LeaveRequestStatus.BOOKED,
      leave_type: 'VACATION',
      minutes_charged: 1440,
      day_part: 'FULL',
      note: null,
      cancel_reason: 'Plan geändert',
      reject_reason: null,
      created_by_user_id: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      employee: { id: 'emp-mech', name: 'Lukas', role: 'MECHANIC' },
    };
    mockPrisma.leaveRequest.findFirst.mockResolvedValue(booking);
    mockPrisma.leaveRequest.update.mockResolvedValue({
      ...booking,
      status: LeaveRequestStatus.CANCELLED,
    });

    await service.cancelLeave('leave-1', { reason: 'Plan geändert' });

    expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        leave_request_id: 'leave-1',
        employee_id: 'emp-mech',
        scope: LeaveNoticeScope.MANAGER,
        kind: LeaveNoticeKind.CANCELLED_BY_EMPLOYEE,
        reason: 'Plan geändert',
      }),
    });
  });

  it('records CANCELLED_BY_OFFICE LeaveNotice when office cancels employee leave', async () => {
    mockTenantContext.getAuthenticatedUser.mockReturnValue({
      userId: 'fb-admin',
      role: 'ADMIN',
    });
    const booking = {
      id: 'leave-1',
      tenant_id: 'tenant-1',
      employee_id: 'emp-mech',
      start_on: new Date('2099-07-01T00:00:00.000Z'),
      end_on: new Date('2099-07-03T00:00:00.000Z'),
      status: LeaveRequestStatus.BOOKED,
      leave_type: 'VACATION',
      minutes_charged: 1440,
      day_part: 'FULL',
      note: null,
      cancel_reason: 'Betriebsurlaub verschoben',
      reject_reason: null,
      created_by_user_id: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      employee: {
        id: 'emp-mech',
        user_id: 'user-mech',
        name: 'Lukas',
        role: 'MECHANIC',
      },
    };
    mockPrisma.leaveRequest.findFirst.mockResolvedValue(booking);
    mockPrisma.leaveRequest.update.mockResolvedValue({
      ...booking,
      status: LeaveRequestStatus.CANCELLED,
    });

    await service.cancelLeave('leave-1', {
      reason: 'Betriebsurlaub verschoben',
    });

    expect(mockPrisma.leaveNotice.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.CANCELLED_BY_OFFICE,
        reason: 'Betriebsurlaub verschoben',
      }),
    });
  });

  it('scopes listMyLeaveNotices and markMyLeaveNoticeRead to tenant_id and me.id', async () => {
    mockIdentity.resolveMe.mockResolvedValue({ id: 'emp-mech' });
    mockPrisma.leaveNotice.findMany.mockResolvedValue([
      {
        id: 'notice-1',
        tenant_id: 'tenant-1',
        leave_request_id: 'leave-1',
        employee_id: 'emp-mech',
        scope: LeaveNoticeScope.EMPLOYEE,
        kind: LeaveNoticeKind.APPROVED,
        start_on: new Date('2099-07-01T00:00:00.000Z'),
        end_on: new Date('2099-07-03T00:00:00.000Z'),
        reason: null,
        read_at: null,
        createdAt: new Date('2099-06-01T10:00:00.000Z'),
      },
    ]);

    const result = await service.listMyLeaveNotices();
    expect(result).toHaveLength(1);
    expect(mockPrisma.leaveNotice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-1',
          employee_id: 'emp-mech',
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

  it('rejects non-admin on listManagerLeaveNotices', async () => {
    mockIdentity.assertOwnerAdmin.mockImplementation(() => {
      throw new ForbiddenException('Admin only');
    });

    await expect(service.listManagerLeaveNotices()).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mockPrisma.leaveNotice.findMany).not.toHaveBeenCalled();
  });
});
