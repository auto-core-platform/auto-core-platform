import { describe, expect, it } from 'vitest';
import { assertListingVatDisplay } from './vehicle-listing-vat-display.js';

describe('assertListingVatDisplay', () => {
  it.each([
    ['USED', 'STANDARD'],
    ['NEW', null],
    ['DEMO', 'MARGIN'],
  ] as const)(
    'WHEN a %s car with scheme %s is advertised as margin THEN it is refused',
    (inventory_role, tax_scheme) => {
      expect(() =>
        assertListingVatDisplay({ inventory_role, tax_scheme }, 'MARGIN'),
      ).toThrow('standard VAT');
    },
  );

  it('WHEN the car is margin stock THEN margin, standard and no display pass', () => {
    const car = { inventory_role: 'USED', tax_scheme: 'MARGIN' } as const;
    for (const display of ['MARGIN', 'STANDARD', null, undefined] as const) {
      expect(() => assertListingVatDisplay(car, display)).not.toThrow();
    }
  });
});
