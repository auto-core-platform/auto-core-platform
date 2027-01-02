import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  availableSkonto,
  matchPayable,
  planPayable,
  type PayableDebit,
  type PayableInvoice,
} from './bank-payable-match.js';

const D = (value: string | number) => new Prisma.Decimal(value);
// Fixed historic dates: nothing here compares with "today".
const BOOKING = new Date('2026-03-10T00:00:00.000Z');

const invoice = (patch: Partial<PayableInvoice> = {}): PayableInvoice => ({
  id: 'inv-1',
  number: 'ER-2026-0001',
  vendorInvoiceNumber: 'RE-4711',
  vendorName: 'Teile Lieferant GmbH',
  vendorIbanFingerprint: 'fp-vendor',
  total: D('763.20'),
  skontoPercent: null,
  skontoDeadline: null,
  payments: [],
  ...patch,
});

const debit = (patch: Partial<PayableDebit> = {}): PayableDebit => ({
  amount: D('763.20'),
  bookingDate: BOOKING,
  referenceText: null,
  counterpartyName: 'Teile Lieferant GmbH',
  ibanFingerprint: null,
  ...patch,
});

const WITH_SKONTO = {
  skontoPercent: D(2),
  skontoDeadline: new Date('2026-03-15T00:00:00.000Z'),
};

describe('matchPayable', () => {
  it('suggests the bill when the vendor name and the open amount fit', () => {
    const match = matchPayable(debit(), invoice());
    expect(match?.plan).toEqual({
      kind: 'create',
      amount: D('763.20'),
      discount: D(0),
    });
    expect(match?.reasons.map(({ code }) => code)).toEqual([
      'AMOUNT_EXACT',
      'NAME_SIMILAR',
    ]);
  });

  it('ranks the bill number in the reference above name and amount', () => {
    const byReference = matchPayable(
      debit({ referenceText: 'Rechnung ER-2026-0001', counterpartyName: null }),
      invoice(),
    );
    const byName = matchPayable(debit(), invoice());
    expect(byReference?.reasons.map(({ code }) => code)).toContain(
      'INVOICE_NO_IN_REFERENCE',
    );
    expect(byReference!.score).toBeGreaterThan(byName!.score);
  });

  it('finds the bill by the number the supplier printed', () => {
    const match = matchPayable(
      debit({ referenceText: 'RE-4711', counterpartyName: null }),
      invoice(),
    );
    expect(match?.reasons).toContainEqual({
      code: 'INVOICE_NO_IN_REFERENCE',
      value: 'RE-4711',
    });
  });

  it('matches the vendor IBAN even when the amount differs (part payment)', () => {
    const match = matchPayable(
      debit({
        amount: D(300),
        counterpartyName: null,
        ibanFingerprint: 'fp-vendor',
      }),
      invoice(),
    );
    expect(match?.plan).toMatchObject({ kind: 'create', amount: D(300) });
    expect(match?.reasons.map(({ code }) => code)).toEqual([
      'IBAN_MATCHES_VENDOR',
    ]);
  });

  it('gives fees and rent no suggestion: amount alone is no evidence', () => {
    expect(
      matchPayable(
        debit({ counterpartyName: 'Hausverwaltung Mayer' }),
        invoice(),
      ),
    ).toBeNull();
    expect(
      matchPayable(debit({ counterpartyName: null }), invoice()),
    ).toBeNull();
  });

  it('gives a name without a fitting amount no suggestion', () => {
    expect(matchPayable(debit({ amount: D(12) }), invoice())).toBeNull();
  });

  it('gives a debit higher than the open amount no suggestion', () => {
    expect(
      matchPayable(
        debit({ amount: D(900), ibanFingerprint: 'fp-vendor' }),
        invoice(),
      ),
    ).toBeNull();
  });
});

describe('Skonto', () => {
  it('applies the Skonto when the debit is the open amount less Skonto', () => {
    const bill = invoice(WITH_SKONTO);
    // 2 % of 763.20 = 15.26
    const match = matchPayable(debit({ amount: D('747.94') }), bill);
    expect(match?.plan).toEqual({
      kind: 'create',
      amount: D('747.94'),
      discount: D('15.26'),
    });
    expect(match?.reasons).toContainEqual({
      code: 'SKONTO_AMOUNT',
      value: '15.26',
    });
  });

  it('offers no Skonto after the deadline: the debit then is a part payment', () => {
    const late = debit({
      amount: D('747.94'),
      bookingDate: new Date('2026-03-16T00:00:00.000Z'),
    });
    expect(planPayable(late, invoice(WITH_SKONTO))).toEqual({
      kind: 'create',
      amount: D('747.94'),
      discount: D(0),
    });
    expect(availableSkonto(invoice(WITH_SKONTO), late.bookingDate)).toEqual(
      D(0),
    );
  });

  it('offers no Skonto once the bill has a payment', () => {
    const bill = invoice({
      ...WITH_SKONTO,
      payments: [
        {
          id: 'p1',
          amount: D(100),
          discount: D(0),
          paidAt: BOOKING,
          linkedToBank: true,
        },
      ],
    });
    expect(availableSkonto(bill, BOOKING)).toEqual(D(0));
  });
});

describe('payment recorded by hand', () => {
  const recorded = {
    id: 'p-hand',
    amount: D('763.20'),
    discount: D(0),
    paidAt: new Date('2026-03-09T00:00:00.000Z'),
    linkedToBank: false,
  };

  it('links the payment instead of booking a second one', () => {
    const paid = invoice({ payments: [recorded] });
    const match = matchPayable(debit(), paid);
    expect(match?.plan).toEqual({
      kind: 'link',
      paymentId: 'p-hand',
      amount: D('763.20'),
    });
    expect(match?.reasons.map(({ code }) => code)).toContain(
      'PAYMENT_ALREADY_RECORDED',
    );
  });

  it('does not link a payment that another debit already claimed', () => {
    const claimed = invoice({
      payments: [{ ...recorded, linkedToBank: true }],
    });
    expect(planPayable(debit(), claimed)).toBeNull();
  });

  it('ignores a payment recorded long before the booking day', () => {
    const old = invoice({
      payments: [{ ...recorded, paidAt: new Date('2025-03-09T00:00:00.000Z') }],
    });
    expect(planPayable(debit(), old)).toBeNull();
  });

  it('prefers the nearer of two paid bills with the same amount', () => {
    const near = invoice({ id: 'near', payments: [recorded] });
    const far = invoice({
      id: 'far',
      payments: [
        {
          ...recorded,
          id: 'p-far',
          paidAt: new Date('2026-02-27T00:00:00.000Z'),
        },
      ],
    });
    expect(matchPayable(debit(), near)!.score).toBeGreaterThan(
      matchPayable(debit(), far)!.score,
    );
  });
});
