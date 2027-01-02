import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, PaymentStatus, Prisma } from '@prisma/client';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  markCancellationSignedAndReverse,
  markFiscalReceiptSignedAndPaid,
} from './settlement-provider.helpers.js';
import { resolveSettlementAmount } from './settlement-snapshot.validation.js';
import { SETTLEMENT_ERROR_CODES } from './settlement.constants.js';

const params = {
  tenantId: 'tenant-1',
  invoiceId: 'invoice-1',
  paymentId: 'payment-1',
  fiscalReceiptId: 'receipt-1',
  response: {},
  providerHttpStatus: 200,
};

function txWith(invoice: Record<string, unknown>) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    fiscalReceipt: { update: vi.fn() },
    payment: { update: vi.fn() },
    invoice: {
      findFirstOrThrow: vi.fn().mockResolvedValue(invoice),
      updateMany,
    },
  } as unknown as Prisma.TransactionClient;
  return { tx, updateMany };
}

const paidOf = (amount: string) => ({
  total_gross: '1200.00',
  credit_notes: [],
  payments: [{ status: PaymentStatus.SETTLED, amount }],
});

function errorCode(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(UnprocessableEntityException);
    const body = (error as UnprocessableEntityException).getResponse();
    return (body as { code?: string }).code;
  }
  return undefined;
}

describe('split payment (AUT-3318)', () => {
  const invoice = { total_gross: '1200.00', payments: [] };

  it('collects the requested part amount, or the whole rest without one', () => {
    expect(resolveSettlementAmount(invoice, '700.00').toFixed(2)).toBe(
      '700.00',
    );
    expect(resolveSettlementAmount(invoice).toFixed(2)).toBe('1200.00');
  });

  it('refuses more than the open amount and a zero amount', () => {
    expect(errorCode(() => resolveSettlementAmount(invoice, '1200.01'))).toBe(
      SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_EXCEEDS_OUTSTANDING,
    );
    expect(errorCode(() => resolveSettlementAmount(invoice, '0.00'))).toBe(
      SETTLEMENT_ERROR_CODES.SETTLEMENT_AMOUNT_INVALID,
    );
  });

  it('keeps the invoice open after a signed part payment', async () => {
    const { tx, updateMany } = txWith(paidOf('200.00'));

    await markFiscalReceiptSignedAndPaid(tx, params);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('sets the invoice PAID when the signed payment collects the rest', async () => {
    const { tx, updateMany } = txWith(paidOf('1200.00'));

    await markFiscalReceiptSignedAndPaid(tx, params);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: InvoiceStatus.PAID } }),
    );
  });

  it('leaves the status of a partly paid invoice alone on a Storno', async () => {
    const { tx, updateMany } = txWith({ status: InvoiceStatus.FINALIZED });

    await markCancellationSignedAndReverse(tx, params);

    expect(updateMany).not.toHaveBeenCalled();
  });

  it('reopens a PAID invoice on a Storno', async () => {
    const { tx, updateMany } = txWith({ status: InvoiceStatus.PAID });

    await markCancellationSignedAndReverse(tx, params);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: InvoiceStatus.ISSUED } }),
    );
  });
});
