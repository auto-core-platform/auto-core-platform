import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertStockTransferQtysWithinLimit,
  STOCK_TRANSFER_MAX_QTY,
} from './stock-transfer-quantity.js';

describe('assertStockTransferQtysWithinLimit', () => {
  it('accepts the Decimal(10,3) maximum and undefined entries', () => {
    expect(() =>
      assertStockTransferQtysWithinLimit([STOCK_TRANSFER_MAX_QTY, undefined, 1]),
    ).not.toThrow();
  });

  it('throws 400 STOCK_TRANSFER_QTY_TOO_LARGE with max above the limit', () => {
    try {
      assertStockTransferQtysWithinLimit([1, 100000000]);
      throw new Error('expected to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'STOCK_TRANSFER_QTY_TOO_LARGE',
        max: STOCK_TRANSFER_MAX_QTY,
      });
    }
  });
});
