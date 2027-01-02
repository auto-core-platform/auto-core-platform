import { describe, expect, it } from 'vitest';
import { TyreSeason } from '@prisma/client';
import { assertWheelSeasons } from './tyre-wheel-season.js';

const summerOnRear = [
  { position: 'FL' as const, treadMiddleMm: 6, season: TyreSeason.WINTER },
  { position: 'RL' as const, treadMiddleMm: 6, season: TyreSeason.SUMMER },
];

describe('assertWheelSeasons (AUT-4181)', () => {
  it('refuses a summer wheel in a winter set', () => {
    expect(() =>
      assertWheelSeasons(TyreSeason.WINTER, summerOnRear, undefined),
    ).toThrow(
      expect.objectContaining({
        response: { code: 'TYRE_WHEEL_SEASON_MISMATCH' },
      }),
    );
  });

  it('accepts it once confirmed, and ignores the spare', () => {
    expect(() =>
      assertWheelSeasons(TyreSeason.WINTER, summerOnRear, true),
    ).not.toThrow();
    expect(() =>
      assertWheelSeasons(
        TyreSeason.WINTER,
        [{ position: 'SPARE', treadMiddleMm: 6, season: TyreSeason.SUMMER }],
        undefined,
      ),
    ).not.toThrow();
  });
});
