import { LeaveType } from '@prisma/client';
import {
  sickInsideVacationFilter,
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

describe('sickInsideVacationFilter', () => {
  const range = {
    start_on: new Date('2026-12-28T00:00:00Z'),
    end_on: new Date('2026-12-31T00:00:00Z'),
  };

  it('ignores sick leave inside an edited vacation and the vacation around edited sick leave', () => {
    expect(
      sickInsideVacationFilter({ ...range, leave_type: LeaveType.VACATION }),
    ).toMatchObject({ NOT: { leave_type: LeaveType.SICK } });
    expect(
      sickInsideVacationFilter({ ...range, leave_type: LeaveType.SICK }),
    ).toMatchObject({ NOT: { leave_type: LeaveType.VACATION } });
  });

  it('keeps every overlap for other absences', () => {
    expect(
      sickInsideVacationFilter({ ...range, leave_type: LeaveType.SPECIAL }),
    ).toBeUndefined();
  });
});
