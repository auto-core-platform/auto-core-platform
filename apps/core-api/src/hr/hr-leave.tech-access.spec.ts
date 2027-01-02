import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { HrIdentityService } from './hr-identity.service.js';
import { HrLeaveService } from './hr-leave.service.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

/** TECH may manage only their own absences (AUT-2493): other employees' leave stays untouched and unseen. */
describe('HR leave for TECH', () => {
  function build() {
    const prisma = {
      leaveRequest: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'leave-1',
          tenant_id: 't1',
          employee_id: 'emp-other',
          status: 'APPROVED',
          start_on: new Date('2099-01-01'),
          employee: { id: 'emp-other' },
        }),
        update: vi.fn(),
      },
      employee: { findFirst: vi.fn() },
      $transaction: vi.fn(),
    };
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('t1'),
      getAuthenticatedUser: vi
        .fn()
        .mockReturnValue({ userId: 'fb-tech', role: 'TECH' }),
    };
    const identity = new HrIdentityService(
      prisma as never,
      tenantContext as never,
    );
    vi.spyOn(identity, 'resolveMe').mockResolvedValue({
      id: 'emp-me',
      name: 'Mechaniker',
      role: 'TECH' as never,
      hired_on: null,
      annual_leave_minutes: 0,
    });
    const service = new HrLeaveService(
      prisma as never,
      tenantContext as never,
      identity,
      {} as never,
      allSitesScope(),
    );
    return { service, prisma };
  }

  it('cancelLeave of another employee is not found and writes nothing', async () => {
    const { service, prisma } = build();
    await expect(service.cancelLeave('leave-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.leaveRequest.update).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('previewLeave for another employee is forbidden before any employee lookup', async () => {
    const { service, prisma } = build();
    await expect(
      service.previewLeave({
        employeeId: '00000000-0000-4000-8000-000000000001',
        startOn: '2099-01-05',
        endOn: '2099-01-06',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.employee.findFirst).not.toHaveBeenCalled();
  });
});
