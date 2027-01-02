import { describe, expect, it } from 'vitest';
import { signingDay } from './customer-privacy-paper.helpers.js';

describe('signingDay (Vienna calendar day)', () => {
  const now = new Date('2026-12-01T12:00:00.000Z');

  it.each([
    [
      'winter',
      '2026-01-15',
      '2026-01-14T23:00:00.000Z',
      '2026-01-15T22:59:59.999Z',
    ],
    [
      'summer',
      '2026-07-01',
      '2026-06-30T22:00:00.000Z',
      '2026-07-01T21:59:59.999Z',
    ],
    [
      'spring change',
      '2026-03-29',
      '2026-03-28T23:00:00.000Z',
      '2026-03-29T21:59:59.999Z',
    ],
    [
      'autumn change',
      '2026-10-25',
      '2026-10-24T22:00:00.000Z',
      '2026-10-25T22:59:59.999Z',
    ],
  ])('bounds a %s day', (_label, day, start, end) => {
    const result = signingDay(day, now);

    expect(result.dayStart.toISOString()).toBe(start);
    expect(result.dayEnd.toISOString()).toBe(end);
  });

  it('accepts today in Vienna while UTC still shows yesterday', () => {
    const lateUtc = new Date('2026-06-30T22:30:00.000Z');

    expect(signingDay('2026-07-01', lateUtc).suppliedAt).toEqual(lateUtc);
  });

  it.each(['2026-12-02', '2026-02-30', ''])('refuses "%s"', (day) => {
    expect(() => signingDay(day, now)).toThrow('not in the future');
  });
});
