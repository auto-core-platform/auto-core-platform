import { describe, expect, it } from 'vitest';
import { leaveMinutesByEmployeeDate } from './workshop-kpi-schedule.js';

describe('leaveMinutesByEmployeeDate', () => {
  it('counts a day once when uncredited sick leave lies inside vacation (AUT-3088)', () => {
    const schedule = {
      employee_id: 'employee-1',
      site_id: 'site-1',
      effective_from: new Date('2026-01-01T00:00:00Z'),
      days: [
        {
          weekday: 2,
          is_working: true,
          start_time: '08:00',
          end_time: '16:00',
          break_minutes: 0,
        },
      ],
    };
    const tuesday = {
      employee_id: 'employee-1',
      start_on: new Date('2026-12-29T00:00:00Z'),
      end_on: new Date('2026-12-29T00:00:00Z'),
      minutes_charged: 480,
    };

    const allocations = leaveMinutesByEmployeeDate(
      [tuesday, tuesday],
      [schedule],
    );

    expect([...allocations.values()]).toEqual([480]);
  });
});
