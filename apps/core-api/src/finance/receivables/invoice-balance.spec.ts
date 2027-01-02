import { describe, expect, it } from 'vitest';
import { CreditNoteStatus, PaymentStatus, Prisma } from '@prisma/client';
import {
  computeInvoiceBalance,
  derivePaymentState,
  invoiceBalanceSelect,
  mapInvoiceBalanceSqlRow,
} from './invoice-balance.js';

describe('computeInvoiceBalance', () => {
  it.each([
    {
      name: 'unpaid invoice',
      gross: '120.00',
      creditNotes: [],
      payments: [],
      expected: {
        gross: '120.00',
        credited: '0.00',
        paid: '0.00',
        pending: '0.00',
        outstanding: '120.00',
        signedBalance: '120.00',
      },
    },
    {
      name: 'partial settled payment',
      gross: '120.00',
      creditNotes: [],
      payments: [{ status: PaymentStatus.SETTLED, amount: '50.00' }],
      expected: {
        gross: '120.00',
        credited: '0.00',
        paid: '50.00',
        pending: '0.00',
        outstanding: '70.00',
        signedBalance: '70.00',
      },
    },
    {
      name: 'multiple settled and external payments',
      gross: '120.00',
      creditNotes: [],
      payments: [
        { status: PaymentStatus.SETTLED, amount: '30.00' },
        { status: PaymentStatus.SETTLED_EXTERNAL, amount: '40.00' },
        { status: PaymentStatus.SETTLED, amount: '50.00' },
      ],
      expected: {
        gross: '120.00',
        credited: '0.00',
        paid: '120.00',
        pending: '0.00',
        outstanding: '0.00',
        signedBalance: '0.00',
      },
    },
    {
      name: 'finalized credit note with partial payment; draft and void CNs ignored',
      gross: '120.00',
      creditNotes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '20.00' },
        { status: CreditNoteStatus.DRAFT, total_gross: '50.00' },
        { status: CreditNoteStatus.VOID, total_gross: '30.00' },
      ],
      payments: [{ status: PaymentStatus.SETTLED, amount: '30.00' }],
      expected: {
        gross: '120.00',
        credited: '20.00',
        paid: '30.00',
        pending: '0.00',
        outstanding: '70.00',
        signedBalance: '70.00',
      },
    },
    {
      name: 'reversed and rejected payments ignored; pending and unknown reported in pending only',
      gross: '120.00',
      creditNotes: [],
      payments: [
        { status: PaymentStatus.SETTLED, amount: '20.00' },
        { status: PaymentStatus.REVERSED, amount: '100.00' },
        { status: PaymentStatus.REJECTED, amount: '50.00' },
        { status: PaymentStatus.PENDING, amount: '30.00' },
        { status: PaymentStatus.UNKNOWN, amount: '10.00' },
      ],
      expected: {
        gross: '120.00',
        credited: '0.00',
        paid: '20.00',
        pending: '40.00',
        outstanding: '100.00',
        signedBalance: '100.00',
      },
    },
    {
      name: 'overpayment yields negative signedBalance and zero outstanding',
      gross: '100.00',
      creditNotes: [
        { status: CreditNoteStatus.FINALIZED, total_gross: '10.00' },
      ],
      payments: [{ status: PaymentStatus.SETTLED, amount: '115.00' }],
      expected: {
        gross: '100.00',
        credited: '10.00',
        paid: '115.00',
        pending: '0.00',
        outstanding: '0.00',
        signedBalance: '-25.00',
      },
    },
    {
      name: 'decimal precision avoids binary float drift (0.10 + 0.20 == 0.30)',
      gross: '0.30',
      creditNotes: [],
      payments: [
        { status: PaymentStatus.SETTLED, amount: '0.10' },
        { status: PaymentStatus.SETTLED, amount: '0.20' },
      ],
      expected: {
        gross: '0.30',
        credited: '0.00',
        paid: '0.30',
        pending: '0.00',
        outstanding: '0.00',
        signedBalance: '0.00',
      },
    },
  ])('$name', ({ gross, creditNotes, payments, expected }) => {
    const result = computeInvoiceBalance({
      total_gross: new Prisma.Decimal(gross),
      credit_notes: creditNotes.map((cn) => ({
        status: cn.status,
        total_gross: new Prisma.Decimal(cn.total_gross),
      })),
      payments: payments.map((p) => ({
        status: p.status,
        amount: new Prisma.Decimal(p.amount),
      })),
    });

    expect({
      gross: result.gross.toFixed(2),
      credited: result.credited.toFixed(2),
      paid: result.paid.toFixed(2),
      pending: result.pending.toFixed(2),
      outstanding: result.outstanding.toFixed(2),
      signedBalance: result.signedBalance.toFixed(2),
    }).toEqual(expected);
  });

  it('excludes a specific payment id when excludePaymentId is provided', () => {
    const result = computeInvoiceBalance(
      {
        total_gross: new Prisma.Decimal('120.00'),
        credit_notes: [],
        payments: [
          { id: 'p-1', status: PaymentStatus.SETTLED, amount: '50.00' },
          { id: 'p-2', status: PaymentStatus.SETTLED, amount: '70.00' },
        ],
      },
      { excludePaymentId: 'p-2' },
    );

    expect(result.paid.toFixed(2)).toBe('50.00');
    expect(result.outstanding.toFixed(2)).toBe('70.00');
    expect(result.signedBalance.toFixed(2)).toBe('70.00');
  });

  it('builds a tenant-scoped Prisma select fragment', () => {
    const select = invoiceBalanceSelect('tenant-42');
    expect(select.credit_notes.where.tenant_id).toBe('tenant-42');
    expect(select.credit_notes.where.status).toBe(CreditNoteStatus.FINALIZED);
    expect(select.payments.where.tenant_id).toBe('tenant-42');
  });

  it('maps SQL row values to 2-decimal Prisma.Decimal fields', () => {
    const mapped = mapInvoiceBalanceSqlRow({
      invoice_id: 'inv-1',
      gross: '120.00',
      credited: '20.00',
      paid: '30.00',
      pending: '10.00',
      outstanding: '70.00',
      signed_balance: '70.00',
    });

    expect(mapped.gross.toFixed(2)).toBe('120.00');
    expect(mapped.credited.toFixed(2)).toBe('20.00');
    expect(mapped.paid.toFixed(2)).toBe('30.00');
    expect(mapped.pending.toFixed(2)).toBe('10.00');
    expect(mapped.outstanding.toFixed(2)).toBe('70.00');
    expect(mapped.signedBalance.toFixed(2)).toBe('70.00');
  });
});

describe('derivePaymentState (AUT-2660)', () => {
  const state = (
    gross: string,
    credits: string[],
    payments: string[],
    pending: string[] = [],
  ) =>
    derivePaymentState(
      computeInvoiceBalance({
        total_gross: gross,
        credit_notes: credits.map((total_gross) => ({
          status: CreditNoteStatus.FINALIZED,
          total_gross,
        })),
        payments: [
          ...payments.map((amount) => ({
            status: PaymentStatus.SETTLED,
            amount,
          })),
          ...pending.map((amount) => ({
            status: PaymentStatus.PENDING,
            amount,
          })),
        ],
      }),
    );

  it.each([
    ['OPEN', '288.00', [], [], []],
    ['OPEN', '288.00', [], [], ['288.00']],
    ['PARTIAL', '288.00', [], ['100.00'], []],
    ['PARTIAL', '288.00', ['50.00'], [], []],
    ['PAID', '288.00', [], ['288.00'], []],
    ['PAID', '288.00', ['38.00'], ['250.00'], []],
    ['CREDITED', '288.00', ['288.00'], [], []],
    ['OVERPAID', '288.00', ['120.00'], ['250.00'], []],
    ['OVERPAID', '288.00', [], ['300.00'], []],
    ['OVERPAID', '288.00', ['288.00'], ['10.00'], []],
  ] as const)(
    'is %s for gross %s, credits %j, payments %j, pending %j',
    (expected, gross, credits, payments, pending) => {
      expect(state(gross, [...credits], [...payments], [...pending])).toBe(
        expected,
      );
    },
  );
});

describe('computeInvoiceBalance with a written-off rest (AUT-2915)', () => {
  const balance = (writeOffs: { amount: string; reversed_on?: Date }[]) =>
    computeInvoiceBalance({
      total_gross: '2565.12',
      credit_notes: [],
      payments: [{ status: PaymentStatus.SETTLED, amount: '2513.82' }],
      write_offs: writeOffs,
    });

  it('counts the write-off as settled', () => {
    const result = balance([{ amount: '51.30' }]);
    expect(result.outstanding.toFixed(2)).toBe('0.00');
    expect(result.writtenOff.toFixed(2)).toBe('51.30');
  });

  it('ignores a reversed write-off', () => {
    const result = balance([{ amount: '51.30', reversed_on: new Date() }]);
    expect(result.outstanding.toFixed(2)).toBe('51.30');
  });
});

describe('computeInvoiceBalance with a bad debt (AUT-4237)', () => {
  const balance = (recovered: string, paid: string) =>
    computeInvoiceBalance({
      total_gross: '1200.00',
      credit_notes: [],
      payments:
        paid === '0.00'
          ? []
          : [{ status: PaymentStatus.SETTLED, amount: paid }],
      write_offs: [
        { reason: 'INSOLVENCY', amount: '1200.00' },
        { reason: 'RECOVERY', amount: recovered },
      ],
    });

  it('takes the written-off amount out of the open amount and shows it as written off', () => {
    const result = balance('0.00', '0.00');
    expect(result.outstanding.toFixed(2)).toBe('0.00');
    expect(result.badDebt.toFixed(2)).toBe('1200.00');
    expect(derivePaymentState(result)).toBe('WRITTEN_OFF');
  });

  it('lowers the bad debt by what came in, the invoice staying closed', () => {
    const result = balance('-500.00', '500.00');
    expect(result.outstanding.toFixed(2)).toBe('0.00');
    expect(result.badDebt.toFixed(2)).toBe('700.00');
    expect(derivePaymentState(result)).toBe('WRITTEN_OFF');
  });

  it('is paid again once everything came in', () => {
    expect(derivePaymentState(balance('-1200.00', '1200.00'))).toBe('PAID');
  });
});
