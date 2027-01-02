import { describe, expect, it } from 'vitest';
import { formatTyreDimension, parseTyreDimension } from './depot-dimension.js';

describe('tyre dimension (ADR-0044 section 9)', () => {
  it.each([
    ['205/55 R16 91V', 205, 55, 16, 91, 'V'],
    ['205/55R16', 205, 55, 16, null, null],
    ['225/45 ZR17 94w', 225, 45, 17, 94, 'W'],
    ['195/65-15 91H', 195, 65, 15, 91, 'H'],
  ])('reads %s', (value, width, ratio, diameter, load, speed) => {
    expect(parseTyreDimension(value)).toEqual({
      width,
      ratio,
      diameter,
      loadCapacity: load,
      speedIndex: speed,
    });
  });

  it.each([null, undefined, '', 'winter tyres', '205/55'])(
    'does not read %s',
    (value) => {
      expect(parseTyreDimension(value)).toBeNull();
    },
  );

  it('writes Width/Ratio RDiameter LoadCapacitySpeedIndex and round-trips', () => {
    const dimension = {
      width: 205,
      ratio: 55,
      diameter: 16,
      loadCapacity: 91,
      speedIndex: 'V',
    };
    expect(formatTyreDimension(dimension)).toBe('205/55 R16 91V');
    expect(parseTyreDimension(formatTyreDimension(dimension))).toEqual(
      dimension,
    );
    expect(
      formatTyreDimension({
        ...dimension,
        loadCapacity: null,
        speedIndex: null,
      }),
    ).toBe('205/55 R16');
  });
});
