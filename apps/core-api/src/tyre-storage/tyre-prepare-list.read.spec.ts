import { localMidnightUtc, mountedSeasonOn } from './tyre-prepare-list.read.js';

const SWAP = {
  summer_swap_month: 3,
  summer_swap_day: 1,
  winter_swap_month: 10,
  winter_swap_day: 1,
};

describe('mountedSeasonOn', () => {
  it.each([
    ['2026-12-07', 'WINTER'],
    ['2026-02-28', 'WINTER'],
    ['2026-03-01', 'SUMMER'],
    ['2026-09-30', 'SUMMER'],
    ['2026-10-01', 'WINTER'],
  ] as const)('%s mounts %s', (date, season) => {
    expect(mountedSeasonOn(date, SWAP)).toBe(season);
  });
});

describe('localMidnightUtc', () => {
  it('maps Vienna midnight to the previous UTC evening in winter and summer', () => {
    expect(localMidnightUtc('Europe/Vienna', '2026-12-07').toISOString()).toBe(
      '2026-12-06T23:00:00.000Z',
    );
    expect(localMidnightUtc('Europe/Vienna', '2026-07-07').toISOString()).toBe(
      '2026-07-06T22:00:00.000Z',
    );
  });
});
