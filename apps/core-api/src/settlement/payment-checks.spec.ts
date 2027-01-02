import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  assertPaymentWarningsConfirmed,
  paymentDateWarnings,
  receiptNumberWarnings,
} from './payment-checks.js';

describe('paymentDateWarnings (AUT-3327)', () => {
  const invoiceDay = new Date('2026-01-10T00:00:00.000Z');
  const today = '2026-03-20';

  it('WHEN the day is the invoice day and recent THEN nothing is asked', () => {
    const recent = new Date('2026-03-01T00:00:00.000Z');

    expect(paymentDateWarnings('2026-03-01', recent, today)).toEqual([]);
  });

  it('WHEN the day is before the invoice date THEN it asks and names the invoice date', () => {
    const recent = new Date('2026-03-10T00:00:00.000Z');

    expect(paymentDateWarnings('2026-03-09', recent, today)).toEqual([
      { kind: 'BEFORE_INVOICE_DATE', invoiceDate: '2026-03-10' },
    ]);
  });

  it.each([
    ['exactly 60 days old', '2026-01-19', []],
    ['61 days old', '2026-01-18', [{ kind: 'OLD_DATE' }]],
  ])('WHEN the day is %s THEN the limit holds', (_case, day, expected) => {
    expect(paymentDateWarnings(day, invoiceDay, today)).toEqual(expected);
  });

  it('WHEN the value carries a time THEN only the day counts', () => {
    expect(
      paymentDateWarnings('2026-01-19T23:00:00.000Z', invoiceDay, today),
    ).toEqual([]);
  });
});

describe('receiptNumberWarnings (AUT-3327)', () => {
  const scope = { tenantId: 't-1', siteId: 's-1', invoiceId: 'inv-1' };

  it('WHEN looked up THEN only other invoices of the same tenant and site count', async () => {
    const findMany = vi.fn().mockResolvedValue([
      { invoice_id: 'inv-2', invoice: { invoice_number: 'RE-2' } },
    ]);

    const warnings = await receiptNumberWarnings(
      { payment: { findMany } } as never,
      scope,
      'K-1',
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 't-1',
          site_id: 's-1',
          invoice_id: { not: 'inv-1' },
          status: { not: 'REVERSED' },
          external_receipt_number: { equals: 'K-1', mode: 'insensitive' },
        },
      }),
    );
    expect(warnings).toEqual([
      { kind: 'RECEIPT_NUMBER_USED', invoiceId: 'inv-2', invoiceNumber: 'RE-2' },
    ]);
  });
});

describe('assertPaymentWarningsConfirmed (AUT-3327)', () => {
  const warnings = [{ kind: 'OLD_DATE' as const }];

  it('WHEN there is a warning and no confirmation THEN it refuses with the warnings', () => {
    let thrown: unknown;
    try {
      assertPaymentWarningsConfirmed(warnings, undefined);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(ConflictException);
    expect((thrown as ConflictException).getResponse()).toMatchObject({
      code: 'PAYMENT_CONFIRMATION_REQUIRED',
      paymentWarnings: warnings,
    });
  });

  it('WHEN confirmed or without warnings THEN it passes', () => {
    expect(() => assertPaymentWarningsConfirmed(warnings, true)).not.toThrow();
    expect(() => assertPaymentWarningsConfirmed([], false)).not.toThrow();
  });
});
