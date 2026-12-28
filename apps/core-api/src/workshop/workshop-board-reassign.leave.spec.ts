import { describe, expect, it } from '@jest/globals';
import {
  appointmentInLeave,
  leavePartOn,
  type BoardLeave,
} from './workshop-board-reassign.leave.js';

// Pure fixtures, never compared with today. 2026-01-15 is CET: local noon is 11:00 UTC.
const DAY = '2026-01-15';
const at = (time: string) => new Date(`${DAY}T${time}:00.000Z`);
const appointment = (from: string, to: string) => ({
  scheduled_start_at: at(from),
  scheduled_end_at: at(to),
});
const leave = (day_part: BoardLeave['day_part']): BoardLeave => ({
  employee_id: 'a',
  start_on: new Date(DAY),
  end_on: new Date(DAY),
  day_part,
});

describe('reassign leave rules (AUT-3753)', () => {
  it('combines the booked halves of one employee on one day', () => {
    expect(leavePartOn([leave('MORNING')], 'a', DAY)).toBe('MORNING');
    expect(leavePartOn([leave('MORNING'), leave('AFTERNOON')], 'a', DAY)).toBe(
      'FULL',
    );
    expect(leavePartOn([leave('FULL')], 'b', DAY)).toBeNull();
    expect(leavePartOn([leave('FULL')], 'a', '2026-01-16')).toBeNull();
  });

  it('blocks only appointments in the absent half', () => {
    const early = appointment('07:00', '09:00');
    const late = appointment('13:00', '14:00');
    const across = appointment('10:00', '12:00');

    expect(appointmentInLeave('MORNING', early, DAY)).toBe(true);
    expect(appointmentInLeave('MORNING', late, DAY)).toBe(false);
    expect(appointmentInLeave('AFTERNOON', early, DAY)).toBe(false);
    expect(appointmentInLeave('AFTERNOON', late, DAY)).toBe(true);
    expect(appointmentInLeave('AFTERNOON', across, DAY)).toBe(true);
  });

  it('blocks nothing without an appointment on that day', () => {
    const none = { scheduled_start_at: null, scheduled_end_at: null };

    expect(appointmentInLeave('MORNING', none, DAY)).toBe(false);
    expect(
      appointmentInLeave(
        'MORNING',
        appointment('07:00', '09:00'),
        '2026-01-16',
      ),
    ).toBe(false);
  });
});
