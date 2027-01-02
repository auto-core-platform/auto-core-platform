import { describe, expect, it } from 'vitest';
import { readDifference } from './accepting-input.js';

describe('readDifference (AUT-1192)', () => {
  it.each([
    ['1', '1.000'],
    ['2,5', '2.500'],
    ['0.125', '0.125'],
    ['-1', '-1.000'],
    ['-0,5', '-0.500'],
  ])('accepts %s', (text, expected) => {
    expect(readDifference({ QuantityDifference: text }).toFixed(3)).toBe(
      expected,
    );
  });

  it.each(['0', '0.000', 'abc', '', '1e3', '--1', ' '])(
    'refuses %j with the type-1 quantity code',
    (text) => {
      expect(() => readDifference({ QuantityDifference: text })).toThrow(
        expect.objectContaining({ soapStatusCode: 'A10302' }),
      );
    },
  );

  it('refuses a missing field', () => {
    expect(() => readDifference({})).toThrow(
      expect.objectContaining({ soapStatusCode: 'A10302' }),
    );
  });
});
