import { describe, expect, it } from 'vitest';
import {
  nextBookedStart,
  unscheduledBayRange,
} from './workshop-board-bay-range.js';

const at = (time: string) => new Date(`2026-08-21T${time}:00.000Z`);
const opening = { start: at('06:00'), end: at('15:00') };

describe('unscheduledBayRange (AUT-3749)', () => {
  it.each([
    ['from now for the open labor hours', '07:00', 1.5, '07:00', '08:30'],
    ['only the current minute without labor', '07:00', 0, '07:00', '07:01'],
    ['from opening when asked earlier', '04:00', 1, '06:00', '07:00'],
    ['in the last open minute after closing', '18:00', 0, '14:59', '15:00'],
  ])('checks %s', (_label, now, hours, start, end) => {
    expect(unscheduledBayRange(at(now), opening, hours)).toEqual({
      start: at(start),
      end: at(end),
    });
  });
});

describe('nextBookedStart (AUT-3749)', () => {
  it('takes the earliest start inside [from, until)', () => {
    const windows = ['06:00', '13:00', '12:00', '16:00'].map((time) => ({
      start: at(time),
    }));

    expect(nextBookedStart(windows, at('08:00'), at('15:00'))).toEqual(
      at('12:00'),
    );
    expect(nextBookedStart(windows, at('14:00'), at('15:00'))).toBeNull();
  });
});
