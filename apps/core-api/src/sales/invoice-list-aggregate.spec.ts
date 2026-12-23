import { describe, expect, it } from '@jest/globals';
import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { aggregateInvoices } from './invoice-list-aggregate.js';

const gross = (value: string) => new Prisma.Decimal(value);

describe('aggregateInvoices (AUT-2850)', () => {
  it('sums every row and groups by status, with payments and credit notes deducted', () => {
    const result = aggregateInvoices([
      {
        status: InvoiceStatus.ISSUED,
        total_gross: gross('100.10'),
        payments: [{ status: PaymentStatus.SETTLED, amount: '40.00' }],
      },
      {
        status: InvoiceStatus.ISSUED,
        total_gross: gross('50.20'),
        credit_notes: [
          { status: CreditNoteStatus.FINALIZED, total_gross: '50.20' },
        ],
      },
      { status: InvoiceStatus.FINALIZED, total_gross: gross('10.00') },
    ]);

    expect(result).toEqual({
      count: 3,
      total_gross: '160.30',
      outstanding_amount: '70.10',
      groups: [
        {
          status: 'FINALIZED',
          count: 1,
          total_gross: '10.00',
          outstanding_amount: '10.00',
        },
        {
          status: 'ISSUED',
          count: 2,
          total_gross: '150.30',
          outstanding_amount: '60.10',
        },
      ],
    });
  });

  it('counts drafts and cancelled invoices without an open amount', () => {
    const result = aggregateInvoices([
      { status: InvoiceStatus.DRAFT, total_gross: gross('5.00') },
      { status: InvoiceStatus.CANCELLED, total_gross: gross('7.00') },
    ]);

    expect(result.total_gross).toBe('12.00');
    expect(result.outstanding_amount).toBe('0.00');
    expect(result.count).toBe(2);
  });

  it('returns zeros and no groups for no match', () => {
    expect(aggregateInvoices([])).toEqual({
      count: 0,
      total_gross: '0.00',
      outstanding_amount: '0.00',
      groups: [],
    });
  });
});
