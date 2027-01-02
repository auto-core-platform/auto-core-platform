import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  looksCollective,
  preselectCollective,
  suggestedVendorId,
} from './bank-collective-match.js';
import type { PayableInvoice } from './bank-payable-match.js';

const d = (value: number) => new Prisma.Decimal(value);
const DAY = new Date();
const LATER = new Date(DAY.getTime() + 86_400_000);

const option = (id: string, number: string, open: number, due = LATER) => ({
  invoiceId: id,
  numbers: [number],
  dueDate: due,
  open: d(open),
  discount: d(0),
});
const transfer = (amount: number, text: string | null = null) => ({
  amount: d(amount),
  booking_date: DAY,
  reference_text: text,
});
const credit = (id: string, number: string, amount: number) => ({
  id,
  credit_number: number,
  remaining_amount: d(amount),
});

const invoice = (number: string, total: number): PayableInvoice => ({
  id: number,
  number,
  vendorInvoiceNumber: number,
  vendorName: 'Teile GmbH',
  vendorIbanFingerprint: 'iban',
  total: d(total),
  skontoPercent: null,
  skontoDeadline: null,
  payments: [],
});
const debit = (
  amount: number,
  extra: Partial<Parameters<typeof looksCollective>[0]> = {},
) => ({
  amount: d(amount),
  bookingDate: DAY,
  referenceText: null,
  counterpartyName: null,
  ibanFingerprint: null,
  ...extra,
});

describe('collective debit matching (AUT-4617)', () => {
  it('ticks the bills named in the text and the named credit', () => {
    const picked = preselectCollective(
      transfer(80, 'ER-2026-001 GS-9'),
      [option('a', 'ER-2026-001', 100), option('b', 'ER-2026-002', 50, DAY)],
      [credit('c', 'GS-9', 20)],
    );
    expect(picked.preselection).toBe('REFERENCE');
    expect([...picked.billIds]).toEqual(['a']);
    expect([...picked.creditIds]).toEqual(['c']);
  });

  it('else ticks the bills due on the booking day, and credits that fit the sum', () => {
    const picked = preselectCollective(
      transfer(80),
      [option('a', 'ER-1', 100, DAY), option('b', 'ER-2', 50)],
      [credit('c', 'GS-9', 20)],
    );
    expect(picked.preselection).toBe('DUE_DAY');
    expect([...picked.billIds]).toEqual(['a']);
    expect([...picked.creditIds]).toEqual(['c']);
  });

  it('else ticks nothing', () => {
    const picked = preselectCollective(
      transfer(80),
      [option('a', 'ER-1', 100)],
      [credit('c', 'GS-9', 5)],
    );
    expect(picked.preselection).toBe('NONE');
    expect(picked.billIds.size + picked.creditIds.size).toBe(0);
  });

  it('suggests the supplier by IBAN before name', () => {
    const bills = [
      {
        vendorId: 'name',
        vendorName: 'Teile GmbH',
        vendorIbanFingerprint: null,
        numbers: [],
      },
      {
        vendorId: 'iban',
        vendorName: 'Other',
        vendorIbanFingerprint: 'x',
        numbers: [],
      },
    ];
    const bank = {
      remitter_name: 'Teile GmbH',
      remitter_iban_fingerprint: 'x',
      reference_text: null,
    };
    expect(suggestedVendorId(bank, bills)).toBe('iban');
  });

  it('keeps a collection of a supplier open although no single bill fits', () => {
    const bills = [invoice('ER-1', 100), invoice('ER-2', 100)];
    expect(
      looksCollective(debit(180, { ibanFingerprint: 'iban' }), bills),
    ).toBe(true);
    expect(
      looksCollective(debit(180, { referenceText: 'ER-1 ER-2' }), bills),
    ).toBe(true);
    expect(looksCollective(debit(180), bills)).toBe(false);
    expect(
      looksCollective(debit(500, { ibanFingerprint: 'iban' }), bills),
    ).toBe(false);
  });
});
