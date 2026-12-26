import { describe, expect, it, jest } from '@jest/globals';
import {
  carriesDownPayments,
  restoreCreditedDownPaymentInvoice,
} from './down-payment-settlement.js';

const fakeTx = (held: number) => ({
  invoiceDownPayment: { count: jest.fn<(args: unknown) => Promise<number>>(async () => held) },
  invoice: { updateMany: jest.fn<(args: unknown) => Promise<{ count: number }>>(async () => ({ count: 1 })) },
});

// Two tax-rate lines of the same down payment count as one.
const finalInvoice = {
  down_payments: [{ number: 'RE-1' }, { number: 'RE-1' }],
};

describe('restoreCreditedDownPaymentInvoice', () => {
  it('knows which invoices carry down payments', () => {
    expect(carriesDownPayments({ down_payment: true })).toBe(true);
    expect(carriesDownPayments(finalInvoice)).toBe(true);
    expect(carriesDownPayments({})).toBe(false);
  });

  it('lets a final invoice count again while it still holds its down payment', async () => {
    const tx = fakeTx(1);

    await restoreCreditedDownPaymentInvoice(
      tx as never,
      't1',
      'i1',
      finalInvoice,
    );

    expect(tx.invoice.updateMany).toHaveBeenCalledWith({
      where: { id: 'i1', tenant_id: 't1' },
      data: { fully_credited_at: null },
    });
  });

  it('refuses when a newer invoice deducted the down payment meanwhile', async () => {
    const tx = fakeTx(0);

    await expect(
      restoreCreditedDownPaymentInvoice(
        tx as never,
        't1',
        'i1',
        finalInvoice,
      ),
    ).rejects.toMatchObject({
      response: { code: 'DOWN_PAYMENT_DEDUCTED_ELSEWHERE' },
    });
    expect(tx.invoice.updateMany).not.toHaveBeenCalled();
  });
});
