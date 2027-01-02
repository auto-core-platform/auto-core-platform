import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  parseCreditNetAmount,
  parseCreditQuantity,
} from './credit-note-quantity.js';

describe('parseCreditQuantity', () => {
  it.each(['abc', '0,5', '1e3', '', ' ', '--1', '1.2345', '.5'])(
    'rejects %j with 400 and code CREDIT_QUANTITY_INVALID',
    (raw) => {
      let error: unknown;
      try {
        parseCreditQuantity(raw);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'CREDIT_QUANTITY_INVALID',
      });
    },
  );

  it.each([
    ['1', '1'],
    ['0.5', '0.5'],
    ['2.250', '2.25'],
    ['-1.000', '-1'],
  ])('accepts %j', (raw, expected) => {
    expect(parseCreditQuantity(raw).toString()).toBe(expected);
  });

  it('keeps zero parseable so the existing zero check still applies', () => {
    expect(parseCreditQuantity('0').isZero()).toBe(true);
  });
});

describe('parseCreditNetAmount', () => {
  it('accepts up to two decimals', () => {
    expect(parseCreditNetAmount('200').toFixed(2)).toBe('200.00');
    expect(parseCreditNetAmount('12.5').toFixed(2)).toBe('12.50');
  });

  it.each(['abc', '12,5', '-1', '1.234', '', '.5'])(
    'rejects %j with CREDIT_AMOUNT_INVALID',
    (raw) => {
      let error: unknown;
      try {
        parseCreditNetAmount(raw);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'CREDIT_AMOUNT_INVALID',
      });
    },
  );
});
