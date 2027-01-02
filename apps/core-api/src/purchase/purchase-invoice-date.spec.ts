import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  assertInvoiceDateInRange,
  assertInvoiceDateInRangeForSite,
} from './purchase-invoice-date.js';

const TODAY = '2030-06-15';

describe('assertInvoiceDateInRange (AUT-3267)', () => {
  it.each(['2025-06-15', '2030-06-15', '2031-06-15'])(
    'accepts %s on 2030-06-15',
    (day) => {
      expect(() => assertInvoiceDateInRange(day, TODAY)).not.toThrow();
    },
  );

  it.each([
    '2025-06-14',
    '2031-06-16',
    '2206-06-01',
    '1926-12-01',
    '0026-12-01',
  ])('rejects %s with its own code and a field issue', (day) => {
    expect(() => assertInvoiceDateInRange(day, TODAY)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE',
          field_issues: [
            {
              field: 'invoiceDate',
              code: 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE',
            },
          ],
        }),
      }),
    );
  });
});

describe('assertInvoiceDateInRangeForSite (AUT-3267)', () => {
  // 23:30 UTC on 14 June is already 15 June in Vienna.
  beforeEach(() =>
    vi.useFakeTimers({ now: new Date('2030-06-14T23:30:00.000Z') }),
  );
  afterEach(() => vi.useRealTimers());

  const prismaIn = (timezone: string) =>
    ({
      site: { findFirst: vi.fn().mockResolvedValue({ timezone }) },
    }) as never;

  it('takes today from the site time zone, not from UTC', async () => {
    await expect(
      assertInvoiceDateInRangeForSite(
        prismaIn('Europe/Vienna'),
        't1',
        's1',
        '2031-06-15',
      ),
    ).resolves.toBeUndefined();
    await expect(
      assertInvoiceDateInRangeForSite(
        prismaIn('UTC'),
        't1',
        's1',
        '2031-06-15',
      ),
    ).rejects.toMatchObject({
      response: { code: 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE' },
    });
  });
});
