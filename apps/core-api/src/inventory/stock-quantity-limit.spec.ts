import { BadRequestException } from '@nestjs/common';
import {
  MAX_STOCK_QUANTITY_PER_BOOKING,
  assertStockQuantityWithinLimit,
} from './stock-quantity-limit.js';

describe('assertStockQuantityWithinLimit', () => {
  it.each([
    [99_999_999, true],
    [-99_999_999, true],
    [MAX_STOCK_QUANTITY_PER_BOOKING + 0.001, true],
    [MAX_STOCK_QUANTITY_PER_BOOKING, false],
    [-MAX_STOCK_QUANTITY_PER_BOOKING, false],
    [0.001, false],
  ])('quantity %s rejected=%s', (quantity, rejected) => {
    if (!rejected) {
      expect(() => assertStockQuantityWithinLimit(quantity)).not.toThrow();
      return;
    }
    let thrown: unknown;
    try {
      assertStockQuantityWithinLimit(quantity);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_QUANTITY_TOO_LARGE',
      max: String(MAX_STOCK_QUANTITY_PER_BOOKING),
    });
  });
});
