import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { computeInvoiceBalance } from './invoice-balance.js';
import {
  loadInvoiceSettlements,
  type InvoiceSettlementReader,
} from './invoice-settlements.js';

const dec = (value: string) => new Prisma.Decimal(value);

function reader() {
  const payments = vi.fn().mockResolvedValue([
    { invoice_id: 'a', status: 'SETTLED', _sum: { amount: dec('30.00') } },
    { invoice_id: 'a', status: 'PENDING', _sum: { amount: dec('5.00') } },
    { invoice_id: 'b', status: 'UNKNOWN', _sum: { amount: dec('7.00') } },
  ]);
  const creditNotes = vi
    .fn()
    .mockResolvedValue([
      { original_invoice_id: 'a', _sum: { total_gross: dec('20.00') } },
    ]);
  const writeOffs = vi
    .fn()
    .mockResolvedValue([{ invoice_id: 'a', _sum: { amount: dec('1.50') } }]);
  const db: InvoiceSettlementReader = {
    payment: { groupBy: payments },
    creditNote: { groupBy: creditNotes },
    invoiceWriteOff: { groupBy: writeOffs },
  };
  return { db, payments, creditNotes, writeOffs };
}

describe('loadInvoiceSettlements (AUT-4935)', () => {
  it('gives the balance input per invoice, empty for an invoice without any row', async () => {
    const settlementsOf = await loadInvoiceSettlements(reader().db, 't1', {});
    const balanceOf = (id: string) => {
      const balance = computeInvoiceBalance({
        total_gross: '100.00',
        ...settlementsOf(id),
      });
      return [balance.paid, balance.pending, balance.outstanding].map((value) =>
        value.toFixed(2),
      );
    };

    expect(balanceOf('a')).toEqual(['30.00', '5.00', '48.50']);
    expect(balanceOf('b')).toEqual(['0.00', '7.00', '100.00']);
    expect(balanceOf('c')).toEqual(['0.00', '0.00', '100.00']);
  });

  it('limits every read to the tenant and to the invoices of the filter', async () => {
    const { db, payments, creditNotes, writeOffs } = reader();
    const where = { site_id: 'site-1' };

    await loadInvoiceSettlements(db, 't1', where);

    expect(payments.mock.calls[0][0].where).toMatchObject({
      tenant_id: 't1',
      invoice: where,
    });
    expect(creditNotes.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      status: 'FINALIZED',
      original_invoice: where,
    });
    expect(writeOffs.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      reversed_on: null,
      invoice: where,
    });
  });
});
