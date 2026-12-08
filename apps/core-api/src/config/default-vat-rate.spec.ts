import {
  isValidDefaultVatRate,
  resolveDefaultVatRate,
} from './default-vat-rate.js';

describe('resolveDefaultVatRate', () => {
  it.each([undefined, '', '   '])('falls back to 20 for %j', (raw) => {
    expect(resolveDefaultVatRate(raw)).toBe('20');
  });

  it.each([
    ['19', '19'],
    [' 7.7 ', '7.7'],
    ['0', '0'],
    ['0.2', '0.2'],
    ['100', '100'],
  ])('returns the trimmed valid value %j', (raw, expected) => {
    expect(resolveDefaultVatRate(raw)).toBe(expected);
  });

  it.each(['abc', '20%', '-20', '100.01', 'NaN', 'Infinity', '2000', '1e2'])(
    'throws without leaking the value for %j',
    (raw) => {
      let message = '';
      try {
        resolveDefaultVatRate(raw);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain('DEFAULT_VAT_RATE');
      expect(message).not.toContain(raw);
    },
  );
});

describe('isValidDefaultVatRate', () => {
  it('accepts percentages from 0 to 100 and rejects the rest', () => {
    expect(isValidDefaultVatRate('0')).toBe(true);
    expect(isValidDefaultVatRate('100')).toBe(true);
    expect(isValidDefaultVatRate('100.01')).toBe(false);
    expect(isValidDefaultVatRate('-1')).toBe(false);
    expect(isValidDefaultVatRate('')).toBe(false);
  });
});
