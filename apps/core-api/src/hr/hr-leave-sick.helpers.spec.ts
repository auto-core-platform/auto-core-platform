import { describe, expect, it } from 'vitest';
import { LeaveType } from '@prisma/client';
import {
  sickOnVacationFilter,
  vacationRemainders,
} from './hr-leave-sick.helpers.js';

const vacation = { startOn: '2026-12-28', endOn: '2026-12-31' };

describe('vacationRemainders', () => {
  it('keeps the days before and after the sick days', () => {
    expect(
      vacationRemainders(vacation, {
        startOn: '2026-12-29',
        endOn: '2026-12-30',
      }),
    ).toEqual([
      { startOn: '2026-12-28', endOn: '2026-12-28' },
      { startOn: '2026-12-31', endOn: '2026-12-31' },
    ]);
  });

  it('leaves nothing when the sick days cover the whole vacation', () => {
    expect(
      vacationRemainders(vacation, {
        startOn: '2026-12-24',
        endOn: '2027-01-02',
      }),
    ).toEqual([]);
  });
});

describe('sickOnVacationFilter', () => {
  const range = {
    start_on: new Date('2026-12-28T00:00:00Z'),
    end_on: new Date('2026-12-31T00:00:00Z'),
  };

  it('ignores the sick leave on an edited vacation and the vacation under edited sick leave', () => {
    expect(
      sickOnVacationFilter({ ...range, leave_type: LeaveType.VACATION }),
    ).toEqual({
      NOT: {
        leave_type: LeaveType.SICK,
        start_on: { lte: range.end_on },
        end_on: { gte: range.start_on },
      },
    });
    expect(
      sickOnVacationFilter({ ...range, leave_type: LeaveType.SICK }),
    ).toMatchObject({ NOT: { leave_type: LeaveType.VACATION } });
  });

  it('keeps every overlap for other absences', () => {
    expect(
      sickOnVacationFilter({ ...range, leave_type: LeaveType.SPECIAL }),
    ).toBeUndefined();
  });
});
