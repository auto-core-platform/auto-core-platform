import { describe, expect, it } from 'vitest';
import { readCount } from './inventory-input.js';

describe('readCount (AUT-1198)', () => {
  it.each([
    ['0', '0.000'],
    ['8', '8.000'],
    ['2,5', '2.500'],
    ['9999999.999', '9999999.999'],
  ])('accepts %s', (text, expected) => {
    expect(readCount({ Quantity: text }, 'Quantity').toFixed(3)).toBe(expected);
  });

  it.each(['-1', '-0.5', 'abc', '', '1e3', '10000000'])(
    'refuses %j with the type-1 count code',
    (text) => {
      expect(() => readCount({ Quantity: text }, 'Quantity')).toThrow(
        expect.objectContaining({ soapStatusCode: 'A10502' }),
      );
    },
  );

  it('refuses a missing field', () => {
    expect(() => readCount({}, 'Quantity')).toThrow(
      expect.objectContaining({ soapStatusCode: 'A10502' }),
    );
  });
});
