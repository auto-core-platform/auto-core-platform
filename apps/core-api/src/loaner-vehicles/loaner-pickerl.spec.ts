import { describe, expect, it } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  assertLoanerPickerlValidAt,
  resolveLoanerPickerl,
} from './loaner-pickerl.js';

// Pure §57a fixtures: the hand-over instant is passed in, nothing reads the clock.
const austrian = { hu_au_applies: false, hu_au_due_date: null };
const vehicle = (year: number, month: number) => ({
  ...austrian,
  inspection_records: [
    {
      inspected_on: new Date(Date.UTC(year - 1, month - 1, 15)),
      plaketten_valid_until_year: year,
      plaketten_valid_until_month: month,
    },
  ],
});

describe('loaner Pickerl (AUT-3997)', () => {
  it('names the sticker month and the last tolerated day', () => {
    expect(
      resolveLoanerPickerl(vehicle(2024, 1), new Date('2026-12-01T10:00:00Z')),
    ).toEqual({ dueMonth: '2024-01', latestValidUntil: '2024-05-31' });
  });

  it('is unknown without inspection data', () => {
    expect(
      resolveLoanerPickerl(austrian, new Date('2026-12-01T10:00:00Z')),
    ).toBeNull();
    expect(() =>
      assertLoanerPickerlValidAt(austrian, new Date('2026-12-01T10:00:00Z')),
    ).not.toThrow();
  });

  it('shows and blocks nothing for a German vehicle, even with an old record (AUT-4309)', () => {
    const german = { ...vehicle(2024, 1), hu_au_applies: true };
    const at = new Date('2026-12-01T10:00:00Z');

    expect(resolveLoanerPickerl(german, at)).toBeNull();
    expect(() => assertLoanerPickerlValidAt(german, at)).not.toThrow();
  });

  it('allows the hand-over until the end of the last tolerated day in Vienna', () => {
    expect(() =>
      assertLoanerPickerlValidAt(
        vehicle(2024, 1),
        new Date('2024-05-31T21:30:00Z'),
      ),
    ).not.toThrow();
  });

  it('refuses the hand-over from the next Vienna day on', () => {
    expect(() =>
      assertLoanerPickerlValidAt(
        vehicle(2024, 1),
        new Date('2024-05-31T22:30:00Z'),
      ),
    ).toThrow(ConflictException);
  });
});
