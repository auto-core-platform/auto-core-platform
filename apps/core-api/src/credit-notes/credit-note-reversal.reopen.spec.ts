import { describe, expect, it, vi } from 'vitest';
import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import { reopenInvoiceWithOpenAmount } from './credit-note-reversal.reopen.js';

function fakeTx(options: {
  status?: InvoiceStatus;
  paid: string;
  settledFrom?: InvoiceStatus | null;
}) {
  return {
    invoice: {
      findFirst: vi.fn().mockResolvedValue({
        status: options.status ?? InvoiceStatus.PAID,
        total_gross: new Prisma.Decimal('120.00'),
        payments: [
          {
            id: 'payment-1',
            amount: new Prisma.Decimal(options.paid),
            status: PaymentStatus.SETTLED,
          },
        ],
        credit_notes: [
          {
            status: CreditNoteStatus.REVERSED,
            total_gross: new Prisma.Decimal('20.00'),
          },
        ],
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    payment: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.settledFrom
            ? { bank_reopen_status: options.settledFrom }
            : null,
        ),
    },
  };
}

const reopen = (tx: ReturnType<typeof fakeTx>) =>
  reopenInvoiceWithOpenAmount(
    tx as unknown as Prisma.TransactionClient,
    'tenant-1',
    'invoice-1',
  );

const newStatus = (tx: ReturnType<typeof fakeTx>) =>
  (tx.invoice.updateMany.mock.calls[0]?.[0] as { data: { status: string } })
    .data.status;

describe('reopenInvoiceWithOpenAmount (AUT-2954)', () => {
  it('reopens a paid invoice to the status it was settled from', async () => {
    const tx = fakeTx({ paid: '100.00', settledFrom: InvoiceStatus.FINALIZED });

    await reopen(tx);

    expect(newStatus(tx)).toBe(InvoiceStatus.FINALIZED);
  });

  it('reopens to ISSUED when no payment recorded the earlier status', async () => {
    const tx = fakeTx({ paid: '100.00' });

    await reopen(tx);

    expect(newStatus(tx)).toBe(InvoiceStatus.ISSUED);
  });

  it('leaves a paid invoice that owes nothing', async () => {
    const tx = fakeTx({ paid: '120.00' });

    await reopen(tx);

    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });

  it('leaves an invoice that is not PAID', async () => {
    const tx = fakeTx({ paid: '0.00', status: InvoiceStatus.ISSUED });

    await reopen(tx);

    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });
});
