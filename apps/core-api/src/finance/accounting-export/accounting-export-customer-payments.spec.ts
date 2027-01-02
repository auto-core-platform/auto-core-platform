import { describe, expect, it } from 'vitest';
import { PaymentMethod, Prisma } from '@prisma/client';
import { DATEV_ALLOCATION_RULES } from './accounting-export-allocation-rules.js';
import {
  bookingDayOf,
  buildCustomerPaymentCandidate,
  type ExportCustomerPayment,
} from './accounting-export-customer-payments.js';
import { isLeftOutOfExport } from './accounting-export-left-out.js';

const entry = (
  method: PaymentMethod,
  kind: 'PAYMENT' | 'REVERSAL' = 'PAYMENT',
) => ({
  paymentId: 'pay-1',
  kind,
  method,
  amount: new Prisma.Decimal(kind === 'PAYMENT' ? 120 : -120),
  currency: 'EUR',
  date: '2026-05-20',
  valueDate: '2026-05-20',
  recordedDate: '2026-07-03',
  recordedAt: new Date('2026-07-03T10:00:00.000Z'),
  offsetIncoming: false,
});

const run = (createdAt: string, bankStatement = false) => ({
  from: '2026-05-01',
  to: '2026-05-31',
  createdAt: new Date(createdAt),
  bankStatement,
});

const payment = (
  overrides: Partial<ExportCustomerPayment> = {},
  items: unknown[] = [
    { id: 'item-1', accounting_snapshot: null, description: 'Brake Disc' },
  ],
): ExportCustomerPayment =>
  ({
    id: 'pay-1',
    site_id: 'site-1',
    export_booked_at: null,
    export_booked_account: null,
    export_reversed_at: null,
    invoice: {
      id: 'inv-1',
      invoice_number: 'RE-1',
      status: 'PAID',
      site_id: 'site-1',
      legal_entity_id: 'le-1',
      snapshot: null,
      items,
      customer: null,
    },
    ...overrides,
  }) as ExportCustomerPayment;

describe('booking day of a customer payment (AUT-4531)', () => {
  const transfer = entry(PaymentMethod.BANK_TRANSFER);

  it.each([
    ['no run of the value month', [], false, '2026-05-20'],
    [
      'a run before the recording',
      [run('2026-06-02T08:00:00Z')],
      false,
      '2026-07-03',
    ],
    [
      'a run after the recording',
      [run('2026-07-04T08:00:00Z')],
      false,
      '2026-05-20',
    ],
    [
      'an earlier run that left payments to the statement',
      [run('2026-06-02T08:00:00Z', true)],
      false,
      '2026-05-20',
    ],
    [
      'such a run, for a counter entry ACP owes',
      [run('2026-06-02T08:00:00Z', true)],
      true,
      '2026-07-03',
    ],
  ] as const)('%s', (_name, runs, written, day) => {
    expect(bookingDayOf(transfer, runs, written)).toBe(day);
  });
});

describe('customer payment candidate (AUT-4531)', () => {
  const build = (
    row: ExportCustomerPayment,
    kind: 'PAYMENT' | 'REVERSAL' = 'PAYMENT',
  ) =>
    buildCustomerPaymentCandidate(
      {
        entry: entry(PaymentMethod.BANK_TRANSFER, kind),
        payment: row,
        day: '2026-07-03',
      },
      { ...DATEV_ALLOCATION_RULES, customerPaymentSource: 'BANK_STATEMENT' },
    );
  const withDebtor = [
    {
      id: 'item-1',
      description: 'Brake Disc',
      accounting_snapshot: {
        revenueAccount: '8400',
        debtorAccount: '10000',
        taxMode: 'STANDARD',
        taxRate: '20.00',
        countryIso: 'DE',
      },
    },
  ];

  it('counters a booking ACP wrote on its account, although the statement is the source now', () => {
    const booked = payment(
      { export_booked_at: new Date(), export_booked_account: '1200' },
      withDebtor,
    );

    expect(build(booked, 'REVERSAL')?.rows).toEqual([
      expect.objectContaining({
        polarity: 'S',
        gross: '120.00',
        debtorAccount: '10000',
        revenueAccount: '1200',
      }),
    ]);
  });

  it('writes no counter entry for a booking ACP never wrote', () => {
    expect(build(payment({}, withDebtor), 'REVERSAL')).toBeNull();
  });

  it('leaves a payment out when its invoice can never get a customer account', () => {
    const candidate = buildCustomerPaymentCandidate(
      {
        entry: entry(PaymentMethod.BANK_TRANSFER),
        payment: payment(),
        day: '2026-05-20',
      },
      DATEV_ALLOCATION_RULES,
    )!;

    expect(candidate.rows).toEqual([]);
    expect(candidate.blockers.map((blocker) => blocker.code)).toEqual([
      'LEGACY_DOCUMENT_UNSUPPORTED',
    ]);
    expect(isLeftOutOfExport(candidate)).toBe(true);
  });
});
