import { describe, expect, it } from 'vitest';
import { PaymentMethod, PaymentStatus, Prisma } from '@prisma/client';
import { paymentJournalCsv } from './payment-journal-csv.js';
import {
  journalEntries,
  journalTotals,
  type JournalPeriod,
  type JournalSource,
} from './payment-journal-entries.js';

const at = (day: string) => new Date(`${day}T12:00:00.000Z`);

function source(over: Partial<JournalSource> = {}): JournalSource {
  return {
    id: 'p1',
    status: PaymentStatus.SETTLED,
    method: PaymentMethod.CASH,
    amount: new Prisma.Decimal('10.00'),
    currency: 'EUR',
    createdAt: at('2026-03-10'),
    updatedAt: at('2026-03-20'),
    transfer_date: null,
    external_receipt_date: null,
    reversed_at: null,
    bank_reversed_at: null,
    reversed_on: null,
    booked_on: null,
    bank_transaction: null,
    fiscal_receipts: [],
    ...over,
  };
}

const march: JournalPeriod = {
  from: '2026-03-01',
  to: '2026-03-31',
  dateBasis: 'recorded',
};

describe('payment journal entries', () => {
  it('dates an RKSV reversal by its signed Storno receipt, else by the last change', () => {
    const reversed = source({ status: PaymentStatus.REVERSED });
    const dates = (payment: JournalSource) =>
      journalEntries([payment], march).map((entry) => [entry.kind, entry.date]);

    expect(
      dates({
        ...reversed,
        fiscal_receipts: [{ createdAt: at('2026-03-12') }],
      }),
    ).toEqual([
      ['REVERSAL', '2026-03-12'],
      ['PAYMENT', '2026-03-10'],
    ]);
    expect(dates(reversed)[0]).toEqual(['REVERSAL', '2026-03-20']);
    expect(
      dates({ ...reversed, bank_reversed_at: at('2026-03-15') })[0],
    ).toEqual(['REVERSAL', '2026-03-15']);
  });

  it('AUT-4612: takes the stored booking days of a correction and of its reversal as value dates', () => {
    const [reversal, booking] = journalEntries(
      [
        source({
          method: PaymentMethod.BANK_TRANSFER,
          status: PaymentStatus.REVERSED,
          bank_transaction: {
            booking_date: new Date('2026-01-28T00:00:00.000Z'),
          },
          booked_on: new Date('2026-03-10T00:00:00.000Z'),
          reversed_on: new Date('2026-03-15T00:00:00.000Z'),
          bank_reversed_at: at('2026-03-20'),
        }),
      ],
      { ...march, dateBasis: 'value' },
    );

    expect([booking.valueDate, reversal.valueDate]).toEqual([
      '2026-03-10',
      '2026-03-15',
    ]);
  });

  it('takes the bank booking day as value date and the Vienna day as recording day', () => {
    const payment = source({
      method: PaymentMethod.BANK_TRANSFER,
      createdAt: new Date('2026-03-10T23:30:00.000Z'),
      bank_transaction: { booking_date: new Date('2026-03-08T00:00:00.000Z') },
    });
    expect(journalEntries([payment], march)[0]).toMatchObject({
      recordedDate: '2026-03-11',
      valueDate: '2026-03-08',
      date: '2026-03-11',
    });
    expect(
      journalEntries([payment], { ...march, dateBasis: 'value' })[0].date,
    ).toBe('2026-03-08');
  });

  it('keeps totals per currency and nets a reversed offset to zero', () => {
    const offset = source({
      id: 'p2',
      method: PaymentMethod.CREDIT_OFFSET,
      status: PaymentStatus.REVERSED,
      reversed_at: at('2026-03-11'),
    });
    const chf = source({ id: 'p3', currency: 'CHF' });
    const totals = journalTotals(
      journalEntries([source(), offset, chf], march),
    );
    expect(totals.map((row) => row.currency)).toEqual(['EUR', 'CHF']);
    expect(totals[0].total.toFixed(2)).toBe('10.00');
    expect(totals[0].offset.toFixed(2)).toBe('0.00');
    expect(totals[1].total.toFixed(2)).toBe('10.00');
  });
});

describe('payment journal and trade-ins (AUT-3583)', () => {
  it('counts a trade-in as an offset, never as money received', () => {
    const tradeIn = source({
      id: 'p2',
      method: PaymentMethod.TRADE_IN_OFFSET,
      amount: new Prisma.Decimal('7500.00'),
    });
    const [totals] = journalTotals(journalEntries([source(), tradeIn], march));

    expect(totals.total.toFixed(2)).toBe('10.00');
    expect(totals.offset.toFixed(2)).toBe('7500.00');
  });
});

describe('payment journal CSV', () => {
  it('writes German dates, decimal commas and neutralizes formulas', () => {
    const csv = paymentJournalCsv([
      {
        id: 'p1:R',
        kind: 'REVERSAL',
        date: '2026-03-12',
        recordedAt: '2026-03-12T12:00:00.000Z',
        valueDate: '2026-03-12',
        invoiceId: 'i1',
        invoiceNumber: 'RE-1',
        customerName: 'Muster; GmbH',
        siteName: null,
        method: PaymentMethod.CARD,
        amount: '-1234.50',
        currency: 'EUR',
        countsAsMoney: true,
        reversed: false,
        reference: '=SUM(A1)',
        receiptNumber: null,
        userName: 'Anna Beispiel',
      },
    ]);
    const line = csv.split('\r\n')[1];
    expect(line).toMatch(/^12\.03\.2026;/);
    expect(line).toContain('"Muster; GmbH"');
    expect(line).toContain(
      ";Karte;Storno;-1234,50;EUR;ja;'=SUM(A1);;Anna Beispiel",
    );
  });
});
