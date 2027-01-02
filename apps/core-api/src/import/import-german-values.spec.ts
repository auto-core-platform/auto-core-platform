import { describe, expect, it } from 'vitest';
import {
  normalizeImportCountry,
  normalizeImportRimType,
  normalizeImportSeason,
  normalizeImportTyreStatus,
  normalizeImportUnit,
  parseImportAmount,
  toIsoDayText,
} from './import-german-values.js';

describe('import German values (AUT-3481)', () => {
  it.each([
    ['12,50', 12.5],
    ['12.50', 12.5],
    ['1.234,56', 1234.56],
    ['1.200', 1.2],
    ['1.250', 1.25],
    ['1.234.567', 1234567],
    ['1200', 1200],
    ['0', 0],
  ])('reads the amount %s', (raw, expected) => {
    expect(parseImportAmount(raw)).toBe(expected);
  });

  it.each(['', 'abc', '-1,00', '+1', '12,345', '12.345', '0.500', '1,2,3', '12 €'])(
    'rejects the amount "%s"',
    (raw) => {
      expect(parseImportAmount(raw)).toBeNull();
    },
  );

  it('turns a German day into an ISO day and leaves other text alone', () => {
    expect(toIsoDayText('10.04.2026')).toBe('2026-04-10');
    expect(toIsoDayText('1.4.2026')).toBe('2026-04-01');
    expect(toIsoDayText('2026-04-10')).toBe('2026-04-10');
    expect(toIsoDayText('April')).toBe('April');
  });

  it.each([
    [normalizeImportCountry, 'Deutschland', 'DE'],
    [normalizeImportCountry, 'österreich', 'AT'],
    [normalizeImportCountry, 'Schweiz', 'CH'],
    [normalizeImportCountry, 'AT', 'AT'],
    [normalizeImportUnit, 'Stück', 'pcs'],
    [normalizeImportUnit, 'Liter', 'l'],
    [normalizeImportUnit, 'pcs', 'pcs'],
    [normalizeImportSeason, 'Winter', 'WINTER'],
    [normalizeImportSeason, 'Ganzjahr', 'ALL_SEASON'],
    [normalizeImportSeason, 'SUMMER', 'SUMMER'],
    [normalizeImportRimType, 'Alu', 'ALLOY'],
    [normalizeImportRimType, 'ohne', 'NONE'],
    [normalizeImportTyreStatus, 'Eingelagert', 'IN_STORAGE'],
    [normalizeImportTyreStatus, 'Ausgegeben', 'RETURNED'],
    [normalizeImportTyreStatus, 'IN_STORAGE', 'IN_STORAGE'],
  ])('%o reads %s as %s', (normalize, raw, expected) => {
    expect(normalize(raw)).toBe(expected);
  });

  it('keeps unknown and inherited-property words unchanged', () => {
    expect(normalizeImportCountry('Atlantis')).toBe('Atlantis');
    expect(normalizeImportUnit('constructor')).toBe('constructor');
    expect(normalizeImportSeason('toString')).toBe('toString');
  });
});
