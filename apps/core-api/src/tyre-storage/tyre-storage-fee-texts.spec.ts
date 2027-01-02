import { describe, expect, it } from 'vitest';
import { storageFeeTexts } from './tyre-storage-fee-texts.js';

describe('storageFeeTexts (AUT-4195)', () => {
  it.each([
    ['de', 'SUMMER', '2026-W', 'Einlagerung Sommerräder, Winter 2026/27'],
    ['de', 'WINTER', '2027-S', 'Einlagerung Winterräder, Sommer 2027'],
    ['de', 'ALL_SEASON', '2099-W', 'Einlagerung Ganzjahresräder, Winter 2099/00'],
    ['en', 'SUMMER', '2026-W', 'Storage of summer wheels, winter 2026/27'],
    ['en', 'WINTER', '2027-S', 'Storage of winter wheels, summer 2027'],
  ] as const)(
    'names wheels and season in the business language (%s, %s, %s)',
    (language, season, period, description) => {
      expect(
        storageFeeTexts({ language, customText: null, season, period })
          .description,
      ).toBe(description);
    },
  );

  it.each([
    ['de', 'Reifeneinlagerung'],
    ['en', 'Tyre storage'],
    [null, 'Reifeneinlagerung'],
  ] as const)('titles the own task (%s)', (language, taskTitle) => {
    expect(
      storageFeeTexts({
        language,
        customText: null,
        season: 'SUMMER',
        period: '2026-W',
      }).taskTitle,
    ).toBe(taskTitle);
  });

  it('keeps the own position text and adds the season', () => {
    expect(
      storageFeeTexts({
        language: 'de',
        customText: 'Lager $& {{period}}',
        season: 'SUMMER',
        period: '2026-W',
      }).description,
    ).toBe('Lager $& {{period}}, Winter 2026/27');
  });
});
