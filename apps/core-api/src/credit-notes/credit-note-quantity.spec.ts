import { BadRequestException } from '@nestjs/common';
import { parseCreditQuantity } from './credit-note-quantity.js';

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
