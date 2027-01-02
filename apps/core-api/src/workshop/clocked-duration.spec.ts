import { describe, expect, it } from 'vitest';
import { clockedMs } from './clocked-duration.js';

const at = (time: string) => new Date(`2026-12-30T${time}Z`);

describe('clockedMs', () => {
  it('counts the hour that is shown, whatever the seconds of the start', () => {
    expect(clockedMs(at('07:00:28.136'), at('08:00:00'))).toBe(3_600_000);
  });

  it('adds up to the whole span for entries that follow each other', () => {
    const parts =
      clockedMs(at('07:00:28'), at('07:20:45')) +
      clockedMs(at('07:20:45'), at('08:00:10'));
    expect(parts).toBe(clockedMs(at('07:00:28'), at('08:00:10')));
  });

  it('counts nothing within one minute', () => {
    expect(clockedMs(at('08:00:05'), at('08:00:55'))).toBe(0);
  });

  it('is never negative', () => {
    expect(clockedMs(at('08:00:00'), at('07:00:00'))).toBe(0);
  });
});
