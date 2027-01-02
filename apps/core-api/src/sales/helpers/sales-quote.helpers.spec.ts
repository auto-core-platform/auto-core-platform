import { describe, expect, it } from 'vitest';
import { SalesOrderStatus } from '@prisma/client';
import {
  assertNotSalesQuote,
  isSalesQuoteExpired,
  parseSalesQuoteValidity,
} from './sales-quote.helpers.js';

describe('sales quote helpers (AUT-3370)', () => {
  // 23:30 UTC is already 11 March in Vienna.
  const now = new Date('2026-03-10T23:30:00Z');

  it('WHEN the validity day is today THEN the quote is still open', () => {
    expect(isSalesQuoteExpired(new Date('2026-03-11'), now)).toBe(false);
    expect(isSalesQuoteExpired(new Date('2026-03-10'), now)).toBe(true);
    expect(isSalesQuoteExpired(null, now)).toBe(false);
  });

  it('WHEN a new validity lies in the past THEN it is refused', () => {
    expect(parseSalesQuoteValidity('2026-03-11', now)).toEqual(
      new Date('2026-03-11'),
    );
    expect(() => parseSalesQuoteValidity('2026-03-10', now)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'SALES_QUOTE_VALIDITY_PAST',
        }),
      }),
    );
  });

  it.each([SalesOrderStatus.QUOTE, SalesOrderStatus.QUOTE_REJECTED])(
    'WHEN the order is %s THEN order-only steps are refused',
    (status) => {
      expect(() => assertNotSalesQuote(status)).toThrow(
        'This is a quote. Convert it to an order first.',
      );
    },
  );

  it('WHEN the order is a normal order THEN order steps pass', () => {
    expect(() => assertNotSalesQuote(SalesOrderStatus.DRAFT)).not.toThrow();
  });
});
