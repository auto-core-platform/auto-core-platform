import { BadRequestException } from '@nestjs/common';
import { EmployeeRole, LeaveRequestStatus, LeaveType } from '@prisma/client';
import {
  assertNotBeforeHireDate,
  deductsFromBalance,
  calculateRemainingLeaveMinutes,
  entitledAllowanceMinutes,
  formatUtcDateOnly,
  splitDateRangeByYear,
  toLeaveRequestDto,
  toUtcDateOnly,
  validateDateRange,
  validateLeaveTransition,
} from './hr-leave.helpers.js';

describe('hr-leave.helpers', () => {
  describe('entitledAllowanceMinutes', () => {
    const hired = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

    it('grants nothing before the hire year', () => {
      expect(entitledAllowanceMinutes(12000, hired('2027-01-04'), 2026, 'AT')).toBe(
        0,
      );
    });

    it('grants the full allowance for hire on 1 January', () => {
      expect(entitledAllowanceMinutes(12000, hired('2027-01-01'), 2027, 'AT')).toBe(
        12000,
      );
    });

    it('prorates by started months for a hire after 1 July (AT)', () => {
      expect(entitledAllowanceMinutes(12000, hired('2026-09-01'), 2026, 'AT')).toBe(
        4000,
      );
      expect(entitledAllowanceMinutes(12000, hired('2026-09-30'), 2026, 'AT')).toBe(
        4000,
      );
    });

    it('grants the full allowance after the hire year or without hire date', () => {
      expect(entitledAllowanceMinutes(12000, hired('2024-05-10'), 2026, 'AT')).toBe(
        12000,
      );
      expect(entitledAllowanceMinutes(12000, null, 2026, 'AT')).toBe(12000);
    });
  });

  describe('assertNotBeforeHireDate', () => {
    it('rejects a start before the hire date with LEAVE_BEFORE_HIRE_DATE', () => {
      try {
        assertNotBeforeHireDate(
          new Date('2027-01-04T00:00:00.000Z'),
          '2027-01-03',
        );
        throw new Error('expected rejection');
      } catch (error) {
        expect(error).toBeInstanceOf(BadRequestException);
        expect((error as BadRequestException).getResponse()).toMatchObject({
          code: 'LEAVE_BEFORE_HIRE_DATE',
          hiredOn: '2027-01-04',
        });
      }
    });

    it('allows the hire date itself and missing hire dates', () => {
      expect(() =>
        assertNotBeforeHireDate(
          new Date('2027-01-04T00:00:00.000Z'),
          '2027-01-04',
        ),
      ).not.toThrow();
      expect(() => assertNotBeforeHireDate(null, '2020-01-01')).not.toThrow();
    });
  });

  describe('toUtcDateOnly', () => {
    it('parses valid YYYY-MM-DD to UTC Date at midnight', () => {
      const date = toUtcDateOnly('2026-06-15');
      expect(date.toISOString()).toBe('2026-06-15T00:00:00.000Z');
    });

    it('throws BadRequestException on invalid format', () => {
      expect(() => toUtcDateOnly('2026/06/15')).toThrow(BadRequestException);
      expect(() => toUtcDateOnly('invalid-date')).toThrow(BadRequestException);
    });
  });

  describe('formatUtcDateOnly', () => {
    it('formats UTC Date to YYYY-MM-DD string', () => {
      const date = new Date('2026-11-20T00:00:00.000Z');
      expect(formatUtcDateOnly(date)).toBe('2026-11-20');
    });
  });

  describe('validateDateRange', () => {
    it('returns ValidatedDateRange for same-day range', () => {
      const res = validateDateRange('2026-04-10', '2026-04-10');
      expect(res.startOnStr).toBe('2026-04-10');
      expect(res.endOnStr).toBe('2026-04-10');
      expect(res.year).toBe(2026);
      expect(res.startOnDate.toISOString()).toBe('2026-04-10T00:00:00.000Z');
      expect(res.endOnDate.toISOString()).toBe('2026-04-10T00:00:00.000Z');
    });

    it('returns ValidatedDateRange for multi-day range in same year', () => {
      const res = validateDateRange('2026-04-10', '2026-04-15');
      expect(res.year).toBe(2026);
    });

    it('throws BadRequestException if endOn is before startOn', () => {
      expect(() => validateDateRange('2026-04-15', '2026-04-10')).toThrow(
        BadRequestException,
      );
    });

    it('throws BadRequestException if range spans two calendar years', () => {
      expect(() => validateDateRange('2026-12-30', '2027-01-02')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('splitDateRangeByYear', () => {
    it('keeps a single-year range as one part', () => {
      const parts = splitDateRangeByYear('2026-09-01', '2026-09-05');
      expect(parts.map((p) => [p.startOnStr, p.endOnStr, p.year])).toEqual([
        ['2026-09-01', '2026-09-05', 2026],
      ]);
    });

    it('splits at each year boundary', () => {
      const parts = splitDateRangeByYear('2026-12-28', '2028-01-02');
      expect(parts.map((p) => [p.startOnStr, p.endOnStr, p.year])).toEqual([
        ['2026-12-28', '2026-12-31', 2026],
        ['2027-01-01', '2027-12-31', 2027],
        ['2028-01-01', '2028-01-02', 2028],
      ]);
    });

    it('throws BadRequestException when end is before start', () => {
      expect(() => splitDateRangeByYear('2027-01-02', '2026-12-30')).toThrow(
        BadRequestException,
      );
    });
  });

  describe('validateLeaveTransition', () => {
    it('allows updating a BOOKED leave request', () => {
      expect(() =>
        validateLeaveTransition(LeaveRequestStatus.BOOKED, 'update'),
      ).not.toThrow();
    });

    it('throws BadRequestException when attempting to edit a CANCELLED leave request', () => {
      expect(() =>
        validateLeaveTransition(LeaveRequestStatus.CANCELLED, 'update'),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'LEAVE_CANCELLED_NOT_EDITABLE',
          }),
        }),
      );
    });

    it('allows cancel action on CANCELLED leave request (idempotent)', () => {
      expect(() =>
        validateLeaveTransition(LeaveRequestStatus.CANCELLED, 'cancel'),
      ).not.toThrow();
    });
  });

  describe('calculateRemainingLeaveMinutes', () => {
    it('calculates remaining minutes correctly', () => {
      const remaining = calculateRemainingLeaveMinutes(12875, 2575, 2850);
      expect(remaining).toBe(12600);
    });
  });

  describe('toLeaveRequestDto', () => {
    it('maps leave request without employee relation', () => {
      const booking = {
        id: 'req-1',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-07-01T00:00:00.000Z'),
        end_on: new Date('2026-07-05T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: LeaveType.VACATION,
        minutes_charged: 2575,
        day_part: 'FULL' as const,
        note: 'Holiday',
        cancel_reason: null,
        reject_reason: null,
        decided_by_user_id: null,
        decided_at: null,
        created_by_user_id: 'user-1',
        createdAt: new Date('2026-06-01T10:00:00.000Z'),
        updatedAt: new Date('2026-06-01T10:00:00.000Z'),
      };

      const dto = toLeaveRequestDto(booking);
      expect(dto.id).toBe('req-1');
      expect(dto.employeeId).toBe('emp-1');
      expect(dto.startOn).toBe('2026-07-01');
      expect(dto.endOn).toBe('2026-07-05');
      expect(dto.status).toBe(LeaveRequestStatus.BOOKED);
      expect(dto.minutesCharged).toBe(2575);
      expect(dto.note).toBe('Holiday');
      expect(dto.createdByUserId).toBe('user-1');
      expect(dto.employee).toBeUndefined();
    });

    it('maps leave request with employee relation', () => {
      const booking = {
        id: 'req-1',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-07-01T00:00:00.000Z'),
        end_on: new Date('2026-07-05T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: LeaveType.VACATION,
        minutes_charged: 2575,
        day_part: 'FULL' as const,
        note: null,
        cancel_reason: null,
        reject_reason: null,
        decided_by_user_id: null,
        decided_at: null,
        created_by_user_id: null,
        createdAt: new Date('2026-06-01T10:00:00.000Z'),
        updatedAt: new Date('2026-06-01T10:00:00.000Z'),
        employee: {
          id: 'emp-1',
          name: 'Jane Doe',
          role: EmployeeRole.PARTS_CLERK,
        },
      };

      const dto = toLeaveRequestDto(booking);
      expect(dto.employee).toEqual({
        id: 'emp-1',
        name: 'Jane Doe',
        role: EmployeeRole.PARTS_CLERK,
      });
    });

    describe('leave type and sick privacy (AUT-1433)', () => {
      const sick = {
        id: 'req-2',
        tenant_id: 'tenant-1',
        employee_id: 'emp-1',
        start_on: new Date('2026-07-01T00:00:00.000Z'),
        end_on: new Date('2026-07-02T00:00:00.000Z'),
        status: LeaveRequestStatus.BOOKED,
        leave_type: LeaveType.SICK,
        minutes_charged: 960,
        day_part: 'FULL' as const,
        note: 'Grippe',
        cancel_reason: 'Irrtum',
        reject_reason: 'Abgelehnt',
        decided_by_user_id: null,
        decided_at: null,
        created_by_user_id: null,
        createdAt: new Date('2026-06-01T10:00:00.000Z'),
        updatedAt: new Date('2026-06-01T10:00:00.000Z'),
      };

      it('shows the sick type and note unmasked by default', () => {
        const dto = toLeaveRequestDto(sick);
        expect(dto.leaveType).toBe('SICK');
        expect(dto.note).toBe('Grippe');
      });

      it('masks sick leave as ABSENT without note for other roles', () => {
        const dto = toLeaveRequestDto(sick, { maskSick: true });
        expect(dto.leaveType).toBe('ABSENT');
        expect(dto.note).toBeNull();
        expect(dto.cancelReason).toBeNull();
        expect(dto.rejectReason).toBeNull();
        expect(dto.minutesCharged).toBe(960);
      });

      it('keeps other types visible when only maskSick is set', () => {
        const dto = toLeaveRequestDto(
          { ...sick, leave_type: LeaveType.SPECIAL },
          { maskSick: true },
        );
        expect(dto.leaveType).toBe('SPECIAL');
        expect(dto.note).toBe('Grippe');
        expect(dto.cancelReason).toBe('Irrtum');
        expect(dto.rejectReason).toBe('Abgelehnt');
      });

      it('redacts note, cancelReason and rejectReason on all leave types when maskNotes is set', () => {
        for (const leaveType of [
          LeaveType.VACATION,
          LeaveType.SPECIAL,
          LeaveType.TIME_OFF_IN_LIEU,
          LeaveType.VOCATIONAL_SCHOOL,
          LeaveType.OTHER,
        ]) {
          const dto = toLeaveRequestDto(
            { ...sick, leave_type: leaveType },
            { maskSick: true, maskNotes: true },
          );
          expect(dto.leaveType).toBe(leaveType);
          expect(dto.note).toBeNull();
          expect(dto.cancelReason).toBeNull();
          expect(dto.rejectReason).toBeNull();
        }
      });
    });
  });

  describe('deductsFromBalance', () => {
    it('deducts only VACATION', () => {
      expect(deductsFromBalance(LeaveType.VACATION)).toBe(true);
      for (const type of [
        LeaveType.TIME_OFF_IN_LIEU,
        LeaveType.SICK,
        LeaveType.SPECIAL,
        LeaveType.VOCATIONAL_SCHOOL,
        LeaveType.OTHER,
      ]) {
        expect(deductsFromBalance(type)).toBe(false);
      }
    });
  });
});
