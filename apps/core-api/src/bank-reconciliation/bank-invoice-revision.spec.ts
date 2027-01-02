import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  invoiceRevision,
  keepBankUndoPossible,
  matchesStoredRevision,
} from './bank-invoice-revision.js';
import type { BankInvoice } from './bank-matching.query.js';

const view = (status: string, updatedAt: string) =>
  ({
    status,
    updatedAt: new Date(updatedAt),
    total_gross: new Prisma.Decimal('1200.00'),
    credit_notes: [],
    payments: [
      { id: 'p1', status: 'SETTLED', amount: new Prisma.Decimal('200.00') },
    ],
  }) as unknown as BankInvoice;

// Written off 1000, the other 200 allocated from the bank: the invoice is paid.
const paid = view('PAID', '2026-12-10T10:00:00Z');
const reopened = view('ISSUED', '2026-12-12T10:00:00Z');

async function reopen(storedRevision: string) {
  const payment = {
    id: 'p1',
    createdAt: new Date('2026-12-10'),
    bank_invoice_revision: storedRevision,
  };
  let current = paid;
  const tx = {
    invoice: {
      findMany: vi.fn(() => Promise.resolve([current])),
    },
    payment: {
      findMany: vi.fn().mockResolvedValue([payment]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  await keepBankUndoPossible(
    tx as unknown as Prisma.TransactionClient,
    {
      tenantId: 't1',
      siteId: 's1',
      legalEntityId: 'le-1',
      invoiceId: 'inv-1',
    },
    async () => {
      current = reopened;
    },
  );
  return { tx, payment };
}

describe('keepBankUndoPossible (AUT-4237)', () => {
  it('lets an allocation that could be undone still be undone afterwards', async () => {
    const { tx, payment } = await reopen(invoiceRevision(paid, 'p1'));
    const [[{ data }]] = tx.payment.updateMany.mock.calls;
    expect(matchesStoredRevision(reopened, { ...payment, ...data })).toBe(true);
  });

  it('does not unblock an allocation the invoice had moved on from', async () => {
    const { tx } = await reopen('v2:other');
    expect(tx.payment.updateMany).not.toHaveBeenCalled();
  });
});
