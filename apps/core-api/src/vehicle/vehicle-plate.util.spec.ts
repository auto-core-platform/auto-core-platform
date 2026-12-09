import {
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
    'strips spaces, hyphens and dots and upper-cases %p',
    (input, expected) => {
      expect(normalizePlate(input)).toBe(expected);
    },
  );

  it.each([[null], [undefined], [''], ['   '], ['- . -']])(
    'returns null for empty input %p',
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
    expect(withPlateNormalized({ plate: '  ' }).plate).toBe('');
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
  it('trims, collapses whitespace and upper-cases', () => {
    expect(formatPlate('  w   777\tua ')).toBe('W 777 UA');
    expect(formatPlate('W-12345AB')).toBe('W-12345AB');
    expect(formatPlate(null)).toBeNull();
  });
});
