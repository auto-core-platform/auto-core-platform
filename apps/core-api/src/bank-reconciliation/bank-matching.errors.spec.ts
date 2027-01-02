import { describe, expect, it } from 'vitest';
import {
  assertBankBookingNotFuture,
  BANK_ALLOCATION_REFUSAL_CODES,
  BANK_STATEMENT_FIELDS,
  bankAllocationExceedsBalance,
  bankAllocationExceedsTransfer,
  bankAllocationInvalidAmount,
  bankForeignCurrency,
  bankInvoiceNotFound,
  bankInvoiceNotOpen,
  bankSettlementPending,
  bankStatementInvalidEntry,
} from './bank-matching.errors.js';

const NOW = new Date('2026-12-14T23:30:00.000Z'); // 00:30 on 15.12. in Vienna

describe('assertBankBookingNotFuture (AUT-2594)', () => {
  it.each(['2026-12-15', '2026-12-14', '2026-01-01'])(
    'allows a booking dated %s (today in Vienna or earlier)',
    (day) => {
      expect(() =>
        assertBankBookingNotFuture(new Date(`${day}T00:00:00.000Z`), NOW),
      ).not.toThrow();
    },
  );

  it('refuses a booking dated after today with BANK_BOOKING_DATE_IN_FUTURE', () => {
    expect(() =>
      assertBankBookingNotFuture(new Date('2026-12-16T00:00:00.000Z'), NOW),
    ).toThrow(
      expect.objectContaining({
        response: expect.objectContaining({
          code: 'BANK_BOOKING_DATE_IN_FUTURE',
        }),
      }),
    );
  });
});

describe('bank refusal errors (AUT-2546)', () => {
  const responseOf = (error: { getResponse(): unknown }) =>
    error.getResponse() as Record<string, unknown>;

  it.each([
    [bankAllocationInvalidAmount(), 400, 'BANK_ALLOCATION_INVALID_AMOUNT'],
    [bankAllocationExceedsBalance(), 409, 'BANK_ALLOCATION_EXCEEDS_BALANCE'],
    [bankAllocationExceedsTransfer(), 409, 'BANK_ALLOCATION_EXCEEDS_TRANSFER'],
    [bankSettlementPending(), 409, 'BANK_SETTLEMENT_PENDING'],
    [bankForeignCurrency(), 409, 'BANK_FOREIGN_CURRENCY'],
    [bankInvoiceNotOpen('DRAFT'), 409, 'BANK_INVOICE_NOT_OPEN'],
    [bankInvoiceNotFound(), 404, 'BANK_INVOICE_NOT_FOUND'],
  ])('maps to its own status and code %#', (error, status, code) => {
    expect(error.getStatus()).toBe(status);
    expect(responseOf(error).code).toBe(code);
  });

  it('keeps the refusal codes a fixed list without dynamic values', () => {
    expect([...BANK_ALLOCATION_REFUSAL_CODES].sort()).toEqual([
      'BANK_ALLOCATION_EXCEEDS_BALANCE',
      'BANK_ALLOCATION_EXCEEDS_TRANSFER',
      'BANK_ALLOCATION_INVALID_AMOUNT',
      'BANK_FOREIGN_CURRENCY',
      'BANK_INVOICE_NOT_OPEN',
      'BANK_SETTLEMENT_PENDING',
    ]);
    for (const error of [
      bankAllocationExceedsBalance(),
      bankAllocationExceedsTransfer(),
      bankAllocationInvalidAmount(),
      bankSettlementPending(),
      bankForeignCurrency(),
    ]) {
      expect(Object.keys(responseOf(error)).sort()).toEqual([
        'code',
        'message',
      ]);
    }
    expect(Object.keys(responseOf(bankInvoiceNotOpen('DRAFT'))).sort()).toEqual(
      ['code', 'invoiceStatus', 'message'],
    );
  });

  it.each(BANK_STATEMENT_FIELDS)('names the entry field %s', (field) => {
    const response = responseOf(bankStatementInvalidEntry(3, field));
    expect(response).toMatchObject({
      code: 'BANK_STATEMENT_INVALID_ENTRY',
      entry: '3',
      field,
    });
  });
});
