import { describe, expect, it } from 'vitest';
import {
  openAmount,
  settledAmount,
  toListRowWithPaymentSummary,
  toPaymentDate,
  withPaymentSummary,
} from './purchase-invoice-payment.helpers.js';

const payments = [
  { amount: '100.00', discount_amount: '2.00', cancelled_at: null },
  { amount: '50.00', discount_amount: '0.00', cancelled_at: new Date() },
];

describe('purchase invoice payment helpers', () => {
  it('counts money plus Skonto of active payments only', () => {
    expect(settledAmount(payments).toFixed(2)).toBe('102.00');
  });

  it('derives the open amount and never goes negative', () => {
    expect(openAmount('150.00', payments).toFixed(2)).toBe('48.00');
    expect(openAmount('50.00', payments).toFixed(2)).toBe('0.00');
  });

  it('adds paid and open amount as strings', () => {
    expect(withPaymentSummary({ total_amount: '150.00' }, payments)).toEqual({
      total_amount: '150.00',
      paid_amount: '102.00',
      open_amount: '48.00',
    });
  });

  it('treats a PAID bill without payment rows as fully paid', () => {
    expect(
      withPaymentSummary({ total_amount: '150.00', status: 'PAID' }, []),
    ).toMatchObject({
      paid_amount: '150.00',
      open_amount: '0.00',
    });
  });

  it('treats a bill with an active counter-entry, and the counter-entry itself, as settled (AUT-2878)', () => {
    expect(
      withPaymentSummary(
        { total_amount: '150.00', reversals: [{ id: 'rev-1' }] },
        [],
      ).open_amount,
    ).toBe('0.00');
    expect(
      withPaymentSummary(
        { total_amount: '-150.00', reverses_invoice_id: 'inv-1' },
        [],
      ).open_amount,
    ).toBe('0.00');
    expect(
      withPaymentSummary({ total_amount: '150.00', reversals: [] }, [])
        .open_amount,
    ).toBe('150.00');
  });

  it('replaces the payment rows by the summary in list rows', () => {
    const row = toListRowWithPaymentSummary({
      total_amount: '150.00',
      payments,
      lines: [],
    });
    expect(row).not.toHaveProperty('payments');
    expect(row).not.toHaveProperty('lines');
    expect(row.open_amount).toBe('48.00');
  });

  it('derives net from the per line rounded amounts and VAT as the rest of the total (AUT-2771)', () => {
    const lines = [
      { quantity: '3', unit_price: '0.335' },
      { quantity: '2', unit_price: '10.00' },
    ];
    const row = toListRowWithPaymentSummary({
      total_amount: '25.21',
      payments: [],
      lines,
    });
    expect(row).toMatchObject({ net_amount: '21.01', tax_amount: '4.20' });
  });

  it.each([
    ['winter, first of the month', '2026-01-31T23:30:00.000Z', '2026-02-01'],
    ['summer, first of the month', '2026-06-30T22:30:00.000Z', '2026-07-01'],
  ])('defaults to the local day at 00:30 in %s', (_name, at, day) => {
    expect(toPaymentDate(undefined, new Date(at))).toEqual(
      new Date(`${day}T00:00:00.000Z`),
    );
  });

  it('does not shift a given payment day', () => {
    const now = new Date('2026-12-06T23:30:00.000Z');
    expect(toPaymentDate('2026-12-01', now).toISOString()).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });
});
