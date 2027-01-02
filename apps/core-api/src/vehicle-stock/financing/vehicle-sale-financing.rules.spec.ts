import { describe, expect, it } from 'vitest';
import { PaymentStatus, Prisma } from '@prisma/client';
import {
  approvalExpiresBeforeHandover,
  dunnableOutstanding,
  privatePartyId,
  splitOpenAmount,
  type FinancedInvoiceInput,
  type FinancingFacts,
} from './vehicle-sale-financing.rules.js';

const loan: FinancingFacts = {
  kind: 'LOAN',
  state: 'APPROVED',
  financed_amount: new Prisma.Decimal(20000),
};

const paid = (amount: number, fromFinancer = false) => ({
  id: `${amount}-${fromFinancer}`,
  status: PaymentStatus.SETTLED,
  amount: new Prisma.Decimal(amount),
  from_financer: fromFinancer,
});

const invoice = (
  ...payments: ReturnType<typeof paid>[]
): FinancedInvoiceInput => ({
  total_gross: new Prisma.Decimal(25000),
  payments,
});

const split = (financing: FinancingFacts, value: FinancedInvoiceInput) => {
  const { customerOpen, bankOpen } = splitOpenAmount(financing, value);
  return [customerOpen.toNumber(), bankOpen.toNumber()];
};

describe('vehicle sale financing rules', () => {
  it('splits the open amount between customer and bank, each paid on its own', () => {
    expect(split(loan, invoice())).toEqual([5000, 20000]);
    expect(split(loan, invoice(paid(5000)))).toEqual([0, 20000]);
    expect(split(loan, invoice(paid(20000, true)))).toEqual([5000, 0]);
  });

  it('keeps a part payment of the customer off the part of the bank', () => {
    expect(split(loan, invoice(paid(1000)))).toEqual([4000, 20000]);
  });

  it('leaves everything to the customer when refused or leased', () => {
    expect(split({ ...loan, state: 'REFUSED' }, invoice())).toEqual([25000, 0]);
    expect(split({ ...loan, kind: 'LEASING' }, invoice())).toEqual([25000, 0]);
  });

  it('keeps the part of the bank off dunning only once it has agreed', () => {
    const dunned = (state: FinancingFacts['state']) =>
      dunnableOutstanding({
        ...invoice(),
        vehicle_sale: { financing: { ...loan, state } },
      }).toNumber();

    expect(dunned('REQUESTED')).toBe(25000);
    expect(dunned('APPROVED')).toBe(5000);
    expect(dunned('PAPERS_SENT')).toBe(5000);
    expect(dunned('REFUSED')).toBe(25000);
    expect(dunnableOutstanding(invoice()).toNumber()).toBe(25000);
  });

  it('flags an approval that ends before the planned handover', () => {
    const day = (value: number) => new Date(Date.UTC(2000, 0, value));
    const expires = (
      validUntil: Date | null,
      handedOverAt: Date | null = null,
    ) =>
      approvalExpiresBeforeHandover({
        handed_over_at: handedOverAt,
        financing: {
          state: 'APPROVED',
          approval_valid_until: validUntil,
          planned_handover_on: day(10),
        },
      });

    expect(expires(day(9))).toBe(true);
    expect(expires(day(10))).toBe(false);
    expect(expires(null)).toBe(false);
    expect(expires(day(9), day(8))).toBe(false);
  });

  it('takes the driver for the person behind a leasing sale', () => {
    expect(privatePartyId({ customer_id: 'company' })).toBe('company');
    expect(
      privatePartyId({
        customer_id: 'company',
        financing: { driver_customer_id: 'driver' },
      }),
    ).toBe('driver');
  });
});
