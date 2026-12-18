import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NotFoundException } from '@nestjs/common';
import { LeaveRequestStatus } from '@prisma/client';
import { HrLeaveService } from './hr-leave.service.js';

/** AUT-2588: ownership is checked before any booking is returned. */
const STATUSES = Object.values(LeaveRequestStatus);
const CLOSED: LeaveRequestStatus[] = [
  LeaveRequestStatus.CANCELLED,
  LeaveRequestStatus.REJECTED,
];

type Caller = 'owner' | 'stranger' | 'privileged';

function build(role: string, status: LeaveRequestStatus, exists = true) {
  const booking = {
    id: 'leave-1',
    tenant_id: 't1',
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
    createdAt: new Date('2098-01-01T00:00:00.000Z'),
    updatedAt: new Date('2098-01-01T00:00:00.000Z'),
    employee: { id: 'emp-owner', name: 'Mitarbeiter', role: 'TECH' },
  };
  const prisma = {
    leaveRequest: {
      findFirst: jest.fn().mockResolvedValue(exists ? booking : null),
      update: jest.fn().mockResolvedValue({ ...booking, status: 'CANCELLED' }),
    },
  };
  const tenantContext = {
    getTenantId: jest.fn().mockResolvedValue('t1'),
    getAuthenticatedUser: jest.fn().mockReturnValue({ userId: 'fb', role }),
  };
  const identity = { resolveMe: jest.fn() };
  const workday = {
    loadTenantCalendar: jest.fn().mockResolvedValue({ timezone: 'UTC' }),
  };
  const service = new HrLeaveService(
    prisma as never,
    tenantContext as never,
    identity as never,
    workday as never,
  );
  return { service, prisma, identity };
}

function callerSetup(caller: Caller) {
  // Privileged callers hold hr.leave.update (ADMIN); the others are TECH.
  const role = caller === 'privileged' ? 'ADMIN' : 'TECH';
  const meId = caller === 'owner' ? 'emp-owner' : 'emp-other';
  return { role, meId };
}

describe('HrLeaveService.cancelLeave ownership first (AUT-2588)', () => {
  describe.each(STATUSES)('status %s', (status) => {
    it.each(['owner', 'privileged'] as Caller[])(
      '%s is served as before',
      async (caller) => {
        const { role, meId } = callerSetup(caller);
        const { service, identity } = build(role, status);
        identity.resolveMe.mockResolvedValue({ id: meId });
        const result = await service.cancelLeave('leave-1');
        expect(result.id).toBe('leave-1');
        if (CLOSED.includes(status)) {
          expect(result.status).toBe(status);
        }
      },
    );

    it('stranger gets 404 without booking data', async () => {
      const { role, meId } = callerSetup('stranger');
      const { service, prisma, identity } = build(role, status);
      identity.resolveMe.mockResolvedValue({ id: meId });
      const error = await service.cancelLeave('leave-1').catch((e) => e);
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
      expect(prisma.leaveRequest.update).not.toHaveBeenCalled();
    });
  });

  it('unknown id answers exactly like a foreign id', async () => {
    const foreign = build('TECH', LeaveRequestStatus.CANCELLED);
    foreign.identity.resolveMe.mockResolvedValue({ id: 'emp-other' });
    const unknown = build('TECH', LeaveRequestStatus.CANCELLED, false);
    unknown.identity.resolveMe.mockResolvedValue({ id: 'emp-other' });
    const a = await foreign.service.cancelLeave('leave-1').catch((e) => e);
    const b = await unknown.service.cancelLeave('leave-1').catch((e) => e);
    expect(a).toBeInstanceOf(NotFoundException);
    expect(b.getStatus()).toBe(a.getStatus());
    expect(b.getResponse()).toEqual(a.getResponse());
  });

  it('decides by permission, not by role name', () => {
    const source = readFileSync(
      join(process.cwd(), 'src/hr/hr-leave.service.ts'),
      'utf8',
    );
    const body = source.slice(
      source.indexOf('private async canManageAllLeave'),
      source.indexOf('private async canManageAllLeave') + 1600,
    );
    expect(body).not.toMatch(/'(OWNER|ADMIN)'/);
  });
});
