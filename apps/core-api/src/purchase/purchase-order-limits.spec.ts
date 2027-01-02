import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { assertPurchaseOrderItemsWithinLimits } from './purchase-order-limits.js';

function codeOf(fn: () => void): string | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(BadRequestException);
    return ((e as BadRequestException).getResponse() as { code: string }).code;
  }
  return undefined;
}

describe('assertPurchaseOrderItemsWithinLimits', () => {
  it.each([
    [
      'quantity',
      { quantity: 100000000, unitCost: 1 },
      'PURCHASE_ORDER_QTY_TOO_LARGE',
    ],
    [
      'negative quantity',
      { quantity: -100000000 },
      'PURCHASE_ORDER_QTY_TOO_LARGE',
    ],
    [
      'unit cost',
      { quantity: 1, unitCost: 99999999999 },
      'PURCHASE_ORDER_UNIT_COST_TOO_LARGE',
    ],
    [
      'update unit cost only',
      { unitCost: 100000 },
      'PURCHASE_ORDER_UNIT_COST_TOO_LARGE',
    ],
    [
      'update quantity only',
      { quantity: 100000 },
      'PURCHASE_ORDER_QTY_TOO_LARGE',
    ],
  ])('rejects too large %s with 400', (_n, item, code) => {
    expect(codeOf(() => assertPurchaseOrderItemsWithinLimits([item]))).toBe(
      code,
    );
  });

  it('accepts values at the cap and empty updates', () => {
    expect(() =>
      assertPurchaseOrderItemsWithinLimits([
        { quantity: 99999, unitCost: 99999.99 },
        {},
      ]),
    ).not.toThrow();
  });
});
