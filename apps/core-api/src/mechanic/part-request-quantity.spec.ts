import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  assertPartRequestQtyWithinLimit,
  MAX_PART_REQUEST_QTY,
} from './part-request-quantity.js';

describe('assertPartRequestQtyWithinLimit', () => {
  it('accepts the cap and small quantities', () => {
    expect(() => assertPartRequestQtyWithinLimit(MAX_PART_REQUEST_QTY)).not.toThrow();
    expect(() => assertPartRequestQtyWithinLimit(0.01)).not.toThrow();
  });

  it('rejects quantities above the cap with a coded 400', () => {
    let caught: unknown;
    try {
      assertPartRequestQtyWithinLimit(100_000_000);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(BadRequestException);
    expect((caught as BadRequestException).getResponse()).toMatchObject({
      code: 'PART_REQUEST_QTY_TOO_LARGE',
      max: MAX_PART_REQUEST_QTY,
    });
  });
});
