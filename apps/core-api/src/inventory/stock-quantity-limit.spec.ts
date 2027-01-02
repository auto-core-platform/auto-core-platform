import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  MAX_STOCK_QUANTITY_PER_BOOKING,
  assertResultingStockWithinColumnLimit,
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

describe('assertResultingStockWithinColumnLimit', () => {
  it('rejects a result above 9,999,999.999 with STOCK_QUANTITY_LIMIT_EXCEEDED', () => {
    let thrown: unknown;
    try {
      assertResultingStockWithinColumnLimit('9950000', 100_000);
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(BadRequestException);
    expect((thrown as BadRequestException).getResponse()).toMatchObject({
      code: 'STOCK_QUANTITY_LIMIT_EXCEEDED',
      max: '9999999.999',
    });
  });

  it.each([
    ['9999999.998', 0.001],
    ['9950000', 49_999.999],
    ['10', -5],
    ['0', 100_000],
  ])('allows %s + %s', (current, delta) => {
    expect(() =>
      assertResultingStockWithinColumnLimit(current, delta),
    ).not.toThrow();
  });
});
