import { describe, expect, it } from 'vitest';
import { mapMobileDeFuelCode } from './mobile-de-layout.manifest.js';

describe('mapMobileDeFuelCode', () => {
  it.each([
    ['PETROL', '1'],
    ['DIESEL', '2'],
    ['LPG', '3'],
    ['ELECTRIC', '6'],
    ['HYBRID', '7'],
    ['PHEV', '7'],
    ['HYDROGEN', '8'],
    [null, ''],
  ])('maps the purchase fuel code %s to %s', (fuel, code) => {
    expect(mapMobileDeFuelCode(fuel)).toBe(code);
  });
});
