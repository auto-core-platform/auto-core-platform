import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  allowedPaymentMethods,
  payableDueDate,
  resolvePayment,
  summarizePayable,
  type PayableFacts,
} from './vehicle-payable.helpers.js';
import { toPayableLoan } from './vehicle-payable.mapper.js';

const money = (value: number) => new Prisma.Decimal(value);
const day = (date: Date) => date.toISOString().slice(0, 10);
const now = new Date();

const purchase = (overrides: Partial<PayableFacts> = {}): PayableFacts => ({
  purchase_price: money(1000),
  payable_due_date: new Date(now.getTime() + 5 * 86_400_000),
  payable_cancelled_at: null,
  acquisition_kind: 'DIRECT',
  payments: [],
  ...overrides,
});

describe('payableDueDate', () => {
  // 23:30 UTC in winter is already the next day in Vienna.
  const received = new Date('2026-01-10T23:30:00.000Z');

  it('is the Vienna receipt day for a private seller', () => {
    expect(day(payableDueDate(received, null))).toBe('2026-01-11');
  });

  it("uses the vendor's payment terms, else 30 days", () => {
    expect(day(payableDueDate(received, { payment_term_days: 7 }))).toBe(
      '2026-01-18',
    );
    expect(day(payableDueDate(received, { payment_term_days: null }))).toBe(
      '2026-02-10',
    );
  });
});

describe('summarizePayable', () => {
  const paid = (amount: number, cancelled = false) => ({
    amount: money(amount),
    cancelled_at: cancelled ? now : null,
  });

  it('is open with the unpaid rest; cancelled payments do not count', () => {
    const summary = summarizePayable(
      purchase({ payments: [paid(300), paid(500, true)] }),
      false,
      now,
    );
    expect(summary.status).toBe('OPEN');
    expect(summary.open.toFixed(2)).toBe('700.00');
    expect(summary.isOverdue).toBe(false);
  });

  it('is overdue once the due day has passed', () => {
    const due = new Date(now.getTime() - 3 * 86_400_000);
    expect(
      summarizePayable(purchase({ payable_due_date: due }), false, now)
        .isOverdue,
    ).toBe(true);
  });

  it.each([
    ['PAID', { payments: [paid(1000)] }, false],
    ['SETTLED_BY_SALE', { acquisition_kind: 'TRADE_IN' as const }, false],
    ['BOOKED_AS_BILL', {}, true],
    ['CANCELLED', { payable_cancelled_at: now }, false],
  ])('%s has nothing open', (status, overrides, bookedAsBill) => {
    const summary = summarizePayable(purchase(overrides), bookedAsBill, now);
    expect(summary.status).toBe(status);
    expect(summary.open.toFixed(2)).toBe('0.00');
  });

  it('shows what to get back for a paid, cancelled purchase', () => {
    const summary = summarizePayable(
      purchase({ payable_cancelled_at: now, payments: [paid(250)] }),
      false,
      now,
    );
    expect(summary.status).toBe('REFUND_DUE');
    expect(summary.refundDue.toFixed(2)).toBe('250.00');
  });
});

describe('payment rules', () => {
  it('offers cash outside Germany and offset for private sellers only', () => {
    expect(allowedPaymentMethods('AT', true)).toEqual([
      'BANK_TRANSFER',
      'CASH',
      'OFFSET',
    ]);
    expect(allowedPaymentMethods('DE', false)).toEqual(['BANK_TRANSFER']);
  });

  const context = {
    open: money(100),
    allowed: ['BANK_TRANSFER' as const, 'CASH' as const],
    today: '2026-05-10',
  };
  const request = {
    method: 'BANK_TRANSFER' as const,
    amount: 100,
    paidAt: '2026-05-10',
  };

  it.each([
    ['VEHICLE_PAYABLE_AMOUNT_INVALID', { amount: 0 }],
    ['VEHICLE_PAYABLE_AMOUNT_EXCEEDS_OPEN', { amount: 100.01 }],
    ['VEHICLE_PAYABLE_DATE_INVALID', { paidAt: '2026-05-11' }],
    ['VEHICLE_PAYABLE_CASH_NOT_AVAILABLE', { method: 'OFFSET' as const }],
    ['VEHICLE_PAYABLE_RECEIPT_REQUIRED', { method: 'CASH' as const }],
  ])('refuses with %s', (code, overrides) => {
    expect(() => resolvePayment({ ...request, ...overrides }, context)).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({ code }),
      }),
    );
  });

  it('keeps a receipt number for cash only', () => {
    expect(
      resolvePayment({ ...request, receiptNumber: 'B-1' }, context)
        .receiptNumber,
    ).toBeNull();
    expect(
      resolvePayment(
        { ...request, method: 'CASH', receiptNumber: ' B-1 ' },
        context,
      ).receiptNumber,
    ).toBe('B-1');
  });
});

describe('toPayableLoan (AUT-4509)', () => {
  const loan = (open: boolean | null) =>
    toPayableLoan({
      loan_open: open,
      loan_bank: 'Testbank',
      loan_amount: new Prisma.Decimal('2500.5'),
    } as never);

  it('shows bank and amount of an open loan to accounting', () => {
    expect(loan(true)).toEqual({ bank: 'Testbank', amount: '2500.50' });
  });

  it('shows a declared loan while bank and amount are still missing', () => {
    expect(
      toPayableLoan({
        loan_open: true,
        loan_bank: null,
        loan_amount: null,
      } as never),
    ).toEqual({ bank: null, amount: null });
  });

  it.each([false, null])('shows nothing when loan_open is %s', (open) => {
    expect(loan(open)).toBeNull();
  });
});
