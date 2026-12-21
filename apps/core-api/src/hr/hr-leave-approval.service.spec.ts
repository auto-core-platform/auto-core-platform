import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { LeaveRequestStatus } from '@prisma/client';
import { HrLeaveService } from './hr-leave.service.js';

describe('HrLeaveService approval (AUT-1425)', () => {
  let service: HrLeaveService;
  const mockPrisma = {
    employee: { findFirst: jest.fn(), updateMany: jest.fn() },
    employeeLeaveBalance: {
      findFirst: jest.fn(),
      upsert: jest.fn(),
    },
    leaveRequest: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      create: jest.fn(),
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
  const row = (status: LeaveRequestStatus) => ({
    id: 'leave-1',
    tenant_id: 'tenant-1',
    employee_id: 'emp-1',
    start_on: new Date('2099-12-09T00:00:00.000Z'),
    end_on: new Date('2099-12-11T00:00:00.000Z'),
    status,
    leave_type: 'VACATION' as const,
    minutes_charged: 1440,
    note: null,
    cancel_reason: null,
    reject_reason: null,
    created_by_user_id: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    employee: { id: 'emp-1', name: 'Max', role: 'SALES' },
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
    );
  });

  describe('createMyLeave', () => {
    it('creates REQUESTED when the tenant requires approval', async () => {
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
    });

    it('creates BOOKED by default (setting off)', async () => {
      mockPrisma.tenant.findUnique.mockResolvedValue({
        leave_requires_approval: false,
      });
      const result = await service.createMyLeave({
        startOn: '2099-12-09',
        endOn: '2099-12-11',
      });
      expect(result.status).toBe('BOOKED');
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

    it.each(['approveLeave', 'listPendingLeave'] as const)(
      '%s is OWNER/ADMIN only (403 for others)',
      async (method) => {
        mockIdentity.assertOwnerAdmin.mockImplementation(() => {
          throw new ForbiddenException();
        });
        await expect(
          (service[method] as (id: string) => Promise<unknown>)('leave-1'),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mockPrisma.leaveRequest.updateMany).not.toHaveBeenCalled();
        mockIdentity.assertOwnerAdmin.mockReset();
      },
    );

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
});
