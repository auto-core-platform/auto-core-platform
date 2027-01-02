import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { EmployeeLifecycleService } from './employee-lifecycle.service.js';

describe('EmployeeLifecycleService', () => {
  let service: EmployeeLifecycleService;
  const mockPrisma = {
    $transaction: vi.fn(),
    loanerBooking: { count: vi.fn() },
    tyreSetEvent: { count: vi.fn() },
    employee: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    workshopOrder: {
      count: vi.fn(),
    },
    workshopTask: {
      count: vi.fn(),
    },
    workshopMedia: {
      count: vi.fn(),
    },
    workshopVoiceNoteDraft: {
      count: vi.fn(),
    },
    laborEntry: {
      count: vi.fn(),
    },
    attendanceCorrectionRequest: { count: vi.fn().mockResolvedValue(0) },
    attendanceEvent: {
      count: vi.fn(),
      findFirst: vi.fn(),
    },
    leaveRequest: {
      count: vi.fn(),
    },
    employeeLeaveBalance: {
      count: vi.fn(),
    },
    inspectorEvidenceRevision: {
      count: vi.fn(),
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.inspectorEvidenceRevision.count.mockResolvedValue(0);
    mockPrisma.loanerBooking.count.mockResolvedValue(0);
    mockPrisma.tyreSetEvent.count.mockResolvedValue(0);
    mockPrisma.$transaction.mockImplementation(
      (fn: (tx: unknown) => Promise<unknown>) => fn(mockPrisma),
    );
    service = new EmployeeLifecycleService(
      mockPrisma as unknown as PrismaService,
    );
  });

  it('throws NotFoundException if employee does not exist', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue(null);

    const error: unknown = await service
      .remove('tenant-1', 'emp-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toMatchObject({
      code: 'EMPLOYEE_NOT_FOUND',
    });
  });

  it('throws ConflictException if employee has linked workshop orders', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      name: 'Lukas Hofer',
      is_active: true,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(4);

    const error: unknown = await service
      .remove('tenant-1', 'emp-1')
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'EMPLOYEE_HAS_WORKSHOP_ORDERS',
      employeeName: 'Lukas Hofer',
      count: '4',
      isActive: 'true',
    });
  });

  it('soft-deletes active employee by setting is_active to false', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      is_active: true,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.remove('tenant-1', 'emp-1');

    expect(result).toEqual({ id: 'emp-1', isActive: false });
    expect(mockPrisma.employee.updateMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
      data: { is_active: false },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ['CLOCK_IN', 0],
    ['PAUSE', 0],
    ['DOCTOR', 0],
    ['CLOCK_OUT', 1],
  ])(
    'AUT-2590: blocks soft delete of an active employee (last event %s, open labor %i) with EMPLOYEE_CLOCKED_IN',
    async (type, openLabor) => {
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        name: 'Test',
        is_active: true,
      });
      mockPrisma.workshopOrder.count.mockResolvedValue(0);
      mockPrisma.attendanceEvent.findFirst.mockResolvedValue({ type });
      mockPrisma.laborEntry.count.mockResolvedValue(openLabor);

      await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_CLOCKED_IN' },
      });
      expect(mockPrisma.employee.updateMany).not.toHaveBeenCalled();
    },
  );

  it('blocks hard deletion if inactive employee has linked work records', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(1);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(0);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_WORK_RECORDS', count: '1' },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks hard deletion if inactive employee has linked HR records', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(1);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_HR_RECORDS', count: '1' },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('hard-deletes unreferenced inactive employee', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(0);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);
    mockPrisma.employee.deleteMany.mockResolvedValue({ count: 1 });

    const result = await service.remove('tenant-1', 'emp-1');

    expect(result).toEqual({ id: 'emp-1', deleted: true });
    expect(mockPrisma.employee.deleteMany).toHaveBeenCalledWith({
      where: { id: 'emp-1', tenant_id: 'tenant-1' },
    });
  });

  it('handles concurrent link creation P2003 on hard delete', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(0);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);

    const p2003 = new Prisma.PrismaClientKnownRequestError(
      'Foreign key constraint failed',
      { code: 'P2003', clientVersion: '0' },
    );
    mockPrisma.employee.deleteMany.mockRejectedValue(p2003);

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_LINKED_RECORDS' },
    });
  });

  const setupInactive = () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      name: 'Lukas Hofer',
      is_active: false,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.workshopTask.count.mockResolvedValue(0);
    mockPrisma.workshopMedia.count.mockResolvedValue(0);
    mockPrisma.workshopVoiceNoteDraft.count.mockResolvedValue(0);
    mockPrisma.laborEntry.count.mockResolvedValue(0);
    mockPrisma.attendanceEvent.count.mockResolvedValue(0);
    mockPrisma.leaveRequest.count.mockResolvedValue(0);
    mockPrisma.employeeLeaveBalance.count.mockResolvedValue(0);
  };

  it('counts workshop orders by tenant and mechanic only (no site filter)', async () => {
    mockPrisma.employee.findFirst.mockResolvedValue({
      id: 'emp-1',
      name: 'Lukas Hofer',
      is_active: true,
    });
    mockPrisma.workshopOrder.count.mockResolvedValue(0);
    mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });

    await service.remove('tenant-1', 'emp-1');

    expect(mockPrisma.workshopOrder.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', mechanic_id: 'emp-1' },
    });
  });

  it.each([
    ['loanerBooking', 'licence_checked_by_id'],
    ['tyreSetEvent', 'employee_id'],
  ] as const)(
    'blocks hard deletion when %s references the employee',
    async (model, field) => {
      setupInactive();
      mockPrisma[model].count.mockResolvedValue(2);

      await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
        response: { code: 'EMPLOYEE_HAS_WORK_RECORDS', count: '2' },
      });
      expect(mockPrisma[model].count).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-1', [field]: 'emp-1' },
      });
      expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
    },
  );

  it('blocks hard deletion when the employee accepted a voice note', async () => {
    setupInactive();
    mockPrisma.workshopVoiceNoteDraft.count.mockImplementation(
      (args: { where: Record<string, string> }) =>
        Promise.resolve('accepted_by_employee_id' in args.where ? 3 : 0),
    );

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_WORK_RECORDS', count: '3' },
    });
    expect(mockPrisma.workshopVoiceNoteDraft.count).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', accepted_by_employee_id: 'emp-1' },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it('blocks hard deletion of an inactive employee with workshop orders', async () => {
    setupInactive();
    mockPrisma.workshopOrder.count.mockResolvedValue(2);

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_WORKSHOP_ORDERS', count: '2' },
    });
    expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    [false, 'EMPLOYEE_HAS_WORK_RECORDS'],
    [true, null],
  ])(
    'AUT-4906: orders of a service adviser (active: %s) give %s',
    async (isActive, code) => {
      setupInactive();
      mockPrisma.employee.findFirst.mockResolvedValue({
        id: 'emp-1',
        name: 'Lukas Hofer',
        is_active: isActive,
      });
      mockPrisma.attendanceEvent.findFirst.mockResolvedValue(null);
      mockPrisma.employee.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopOrder.count.mockImplementation(
        (args: { where: Record<string, string> }) =>
          Promise.resolve('service_advisor_id' in args.where ? 2 : 0),
      );

      const removed = service.remove('tenant-1', 'emp-1');

      if (code) {
        await expect(removed).rejects.toMatchObject({
          response: { code, count: '2' },
        });
      } else {
        await expect(removed).resolves.toEqual({
          id: 'emp-1',
          isActive: false,
        });
      }
      expect(mockPrisma.employee.deleteMany).not.toHaveBeenCalled();
    },
  );

  it('runs checks and delete in one serializable transaction', async () => {
    setupInactive();
    mockPrisma.employee.deleteMany.mockResolvedValue({ count: 1 });

    await service.remove('tenant-1', 'emp-1');

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    });
  });

  it('maps a serialization failure (P2034) to a linked-records conflict', async () => {
    setupInactive();
    mockPrisma.$transaction.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('conflict', {
        code: 'P2034',
        clientVersion: '0',
      }),
    );

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_HAS_LINKED_RECORDS' },
    });
  });

  it('throws NotFound when the employee row is gone', async () => {
    setupInactive();
    mockPrisma.employee.deleteMany.mockResolvedValue({ count: 0 });

    await expect(service.remove('tenant-1', 'emp-1')).rejects.toMatchObject({
      response: { code: 'EMPLOYEE_NOT_FOUND' },
    });
    expect(mockPrisma.employee.deleteMany).toHaveBeenCalledTimes(1);
  });
});
