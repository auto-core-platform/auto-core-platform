import { describe, expect, it, vi } from 'vitest';
import { InvoiceStatus, PaymentMethod, Prisma } from '@prisma/client';
import { settleSalePartPayments } from './vehicle-sale-deposit-settlement.js';

const deposit = {
  id: 'd1',
  amount: new Prisma.Decimal(300),
  method: PaymentMethod.BANK_TRANSFER,
  received_on: new Date('2000-01-01T00:00:00.000Z'),
  received_by_user_id: 'u1',
  receipt_number: null,
};

function fakeTx() {
  return {
    payment: { create: vi.fn(() => Promise.resolve({ id: 'p1' })) },
    vehicleDeposit: {
      updateMany: vi.fn(() => Promise.resolve({ count: 1 })),
    },
    invoice: { updateMany: vi.fn(() => Promise.resolve({ count: 1 })) },
  };
}

describe('sale part payments (AUT-4444)', () => {
  // `amountDue` is the price less the trade-in value.
  it.each([
    ['something left after both', 1000, true, InvoiceStatus.FINALIZED],
    ['trade-in and deposit cover the price', 300, true, InvoiceStatus.PAID],
    ['the deposit alone covers the price', 300, false, InvoiceStatus.PAID],
  ])('%s', async (_label, amountDue, hasTradeIn, expected) => {
    const tx = fakeTx();

    const status = await settleSalePartPayments(tx as never, {
      tenantId: 't1',
      invoice: { id: 'i1', status: InvoiceStatus.FINALIZED },
      ownership: { siteId: 's1', legalEntityId: 'l1' },
      deposit: deposit as never,
      hasPartPayment: hasTradeIn,
      amountDue: new Prisma.Decimal(amountDue),
    });

    expect(status).toBe(expected);
    expect(tx.payment.create).toHaveBeenCalledTimes(1);
    expect(tx.invoice.updateMany).toHaveBeenCalledTimes(
      expected === InvoiceStatus.PAID ? 1 : 0,
    );
  });
});
