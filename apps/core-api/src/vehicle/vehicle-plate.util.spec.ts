import { describe, expect, it } from 'vitest';
import {
  plateSearchKey,
  formatPlate,
  normalizePlate,
  withPlateNormalized,
} from './vehicle-plate.util.js';

describe('normalizePlate', () => {
  it.each([
    ['w 12345 a', 'W12345A'],
    ['W-12345-A', 'W12345A'],
    ['W.12345.A', 'W12345A'],
    ['  g 123\tab ', 'G123AB'],
    ['M-AB 1234', 'MAB1234'],
    ['w\u00a012345\ufeffa', 'W12345A'],
  ])(
    'strips spaces, hyphens and dots and upper-cases %o',
    (input, expected) => {
      expect(normalizePlate(input)).toBe(expected);
    },
  );

  it.each([[null], [undefined], [''], ['   '], ['- . -']])(
    'returns null for empty input %o',
    (input) => {
      expect(normalizePlate(input)).toBeNull();
    },
  );
});

describe('withPlateNormalized', () => {
  it('derives plate_normalized when the plate is written', () => {
    expect(withPlateNormalized({ plate: 'w 12345-a', make: 'x' })).toEqual({
      plate: 'W 12345-A',
      make: 'x',
      plate_normalized: 'W12345A',
    });
  });

  it('clears plate_normalized when the plate is cleared', () => {
    expect(withPlateNormalized({ plate: null })).toEqual({
      plate: null,
      plate_normalized: null,
    });
    expect(withPlateNormalized({ plate: '  ' }).plate_normalized).toBeNull();
    expect(withPlateNormalized({ plate: '  ' }).plate).toBeNull();
  });

  it('stores "w 777 ua" as "W 777 UA" on create and update', () => {
    expect(withPlateNormalized({ plate: 'w 777 ua' })).toMatchObject({
      plate: 'W 777 UA',
      plate_normalized: 'W777UA',
    });
    expect(withPlateNormalized({ plate: { set: ' w  777 ua ' } })).toEqual({
      plate: { set: 'W 777 UA' },
      plate_normalized: 'W777UA',
    });
  });

  it('understands the Prisma set form of an update', () => {
    expect(
      withPlateNormalized({ plate: { set: 'g-1.2' } }).plate_normalized,
    ).toBe('G12');
  });

  it('leaves data untouched when the plate is not written', () => {
    const data: { make: string; plate?: string } = { make: 'x' };
    expect(withPlateNormalized(data)).toBe(data);
    expect(withPlateNormalized({ plate: undefined })).not.toHaveProperty(
      'plate_normalized',
    );
  });
});

describe('formatPlate', () => {
  it.each([
    ['  w   777\tua ', 'W 777 UA'],
    ['W-12345AB', 'W-12345AB'],
    [null, null],
  ])('formats %o as %o', (input, expected) => {
    expect(formatPlate(input)).toBe(expected);
  });
});

describe('dashes and umlauts (AUT-3640)', () => {
  it.each(['B-12345', 'B–12345', 'B—12345', 'B−12345', 'B‑12345'])(
    'normalises %s to B12345',
    (plate) => {
      expect(normalizePlate(plate)).toBe('B12345');
    },
  );

  it('compares GÜ, GUE and GU plates as one', () => {
    const keys = ['GÜ-123AB', 'gue 123ab', 'GU123AB'].map(plateSearchKey);
    expect(new Set(keys)).toEqual(new Set(['gu123ab']));
    expect(plateSearchKey(' - ')).toBeNull();
    expect(plateSearchKey(null)).toBeNull();
  });
});
