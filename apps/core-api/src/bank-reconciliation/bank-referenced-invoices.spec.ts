import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import {
  extractInvoiceNumbers,
  loadReferencedInvoices,
} from './bank-referenced-invoices.js';

const transfer = (reference: string | null) =>
  ({
    id: 'bt1',
    tenant_id: 't1',
    legal_entity_id: 'le1',
    reference_text: reference,
  }) as unknown as BankTransaction;

function dbReturning(rows: unknown[], hidden: unknown[] = []) {
  // First query: permitted sites. Second: the number-only lookup of other sites.
  const findMany = vi
    .fn()
    .mockResolvedValueOnce(rows)
    .mockResolvedValueOnce(hidden);
  return { db: { invoice: { findMany } } as never, findMany };
}

const base = {
  id: 'i1',
  status: 'PAID',
  currency: 'EUR',
  legal_entity_id: 'le1',
  invoice_number: 'RE-2026-0009',
  total_gross: new Prisma.Decimal('358.80'),
  credit_notes: [] as { total_gross: Prisma.Decimal; credit_number: string }[],
  payments: [] as {
    status: string;
    amount: Prisma.Decimal;
    bank_transaction_id: string | null;
  }[],
  write_offs: [] as { amount: Prisma.Decimal; reason: string }[],
};

describe('extractInvoiceNumbers', () => {
  it.each([
    ['RE-2026-0009 Anzahlung', ['RE-2026-0009']],
    ['Zahlung INV-0007, danke', ['INV-0007']],
    ['Rechnung AT-2026/0042.', ['AT-2026/0042']],
    ['RE2026-0042;re2026-0042', ['RE2026-0042', 're2026-0042']],
  ])('finds the number in "%s"', (reference, expected) => {
    expect(extractInvoiceNumbers(reference)).toEqual(
      expect.arrayContaining(expected),
    );
  });

  it('returns nothing for empty or digit-less references', () => {
    expect(extractInvoiceNumbers(null)).toEqual([]);
    expect(extractInvoiceNumbers('Miete Dezember')).toEqual([]);
  });

  it('caps the number of candidates', () => {
    const reference = Array.from({ length: 50 }, (_, i) => `A${i}`).join(' ');
    expect(extractInvoiceNumbers(reference).length).toBeLessThanOrEqual(40);
  });
});

describe('loadReferencedInvoices', () => {
  const scope = (reference: string | null) => ({
    transfer: transfer(reference),
    siteIds: ['s1'],
  });

  it('skips the query without a number in the reference', async () => {
    const { db, findMany } = dbReturning([]);
    expect(await loadReferencedInvoices(db, scope('Miete'))).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('scopes the query to tenant and permitted sites', async () => {
    const { db, findMany } = dbReturning([]);
    await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(findMany.mock.calls[0][0].where).toEqual({
      tenant_id: 't1',
      site_id: { in: ['s1'] },
      invoice_number: { in: ['RE-2026-0009'] },
    });
  });

  it('names an invoice of an inaccessible site by number only', async () => {
    const { db, findMany } = dbReturning(
      [],
      [{ invoice_number: 'RE-2026-0009' }],
    );
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([
      {
        invoiceId: null,
        invoiceNumber: 'RE-2026-0009',
        reason: 'NO_SITE_ACCESS',
        creditNoteNumbers: [],
      },
    ]);
    expect(findMany.mock.calls[1][0]).toEqual({
      where: {
        tenant_id: 't1',
        site_id: { not: null, notIn: ['s1'] },
        invoice_number: { in: ['RE-2026-0009'] },
        payments: {
          none: {
            tenant_id: 't1',
            bank_transaction_id: 'bt1',
            status: 'SETTLED',
          },
        },
      },
      select: { invoice_number: true },
    });
  });

  it('reports a fully credited invoice with its credit note', async () => {
    const { db } = dbReturning([
      {
        ...base,
        status: 'ISSUED',
        credit_notes: [
          {
            total_gross: new Prisma.Decimal('358.80'),
            credit_number: 'CN-2026-0001',
          },
        ],
      },
    ]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([
      {
        invoiceId: 'i1',
        invoiceNumber: 'RE-2026-0009',
        reason: 'CREDITED',
        creditNoteNumbers: ['CN-2026-0001'],
      },
    ]);
  });

  const settled = (bank_transaction_id: string) => [
    {
      status: 'SETTLED',
      amount: new Prisma.Decimal('358.80'),
      bank_transaction_id,
    },
  ];

  it('does not flag an invoice paid by this very transfer', async () => {
    const { db } = dbReturning([{ ...base, payments: settled('bt1') }]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([]);
  });

  it('does not flag a partly credited invoice settled by this transfer', async () => {
    const { db } = dbReturning([
      {
        ...base,
        status: 'PAID',
        total_gross: new Prisma.Decimal('1000.00'),
        credit_notes: [
          {
            total_gross: new Prisma.Decimal('200.00'),
            credit_number: 'CN-2026-0002',
          },
        ],
        payments: [
          {
            status: 'SETTLED',
            amount: new Prisma.Decimal('800.00'),
            bank_transaction_id: 'bt1',
          },
        ],
      },
    ]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([]);
  });

  it('still reports a credited invoice without a payment from this transfer', async () => {
    const { db } = dbReturning([
      {
        ...base,
        status: 'ISSUED',
        credit_notes: [
          {
            total_gross: new Prisma.Decimal('358.80'),
            credit_number: 'CN-2026-0003',
          },
        ],
        payments: settled('bt2'),
      },
    ]);
    const result = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(result.map(({ reason }) => reason)).toEqual(['CREDITED']);
  });

  it('still flags an invoice paid by another payment', async () => {
    const { db } = dbReturning([{ ...base, payments: settled('bt2') }]);
    const result = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(result.map(({ reason }) => reason)).toEqual(['PAID']);
  });

  const writeOff = (amount: string, reason = 'INSOLVENCY') => ({
    amount: new Prisma.Decimal(amount),
    reason,
  });

  it.each([
    ['fully written off', { status: 'ISSUED' }, '358.80', []],
    [
      'paid after a partial write-off',
      { status: 'PAID' },
      '100.00',
      ['258.80'],
    ],
  ])(
    'reports a %s invoice as written off, not paid (AUT-4237)',
    async (_name, patch, writtenOff, paid) => {
      const { db, findMany } = dbReturning([
        {
          ...base,
          ...patch,
          write_offs: [writeOff(writtenOff)],
          payments: paid.map((amount) => ({
            status: 'SETTLED',
            amount: new Prisma.Decimal(amount),
            bank_transaction_id: 'bt2',
          })),
        },
      ]);
      const [row] = await loadReferencedInvoices(db, scope('RE-2026-0009'));
      expect(row.reason).toBe('WRITTEN_OFF');
      expect(findMany.mock.calls[0][0].select.write_offs.select).toEqual({
        amount: true,
        reason: true,
      });
    },
  );

  it('keeps a cash discount write-off as paid', async () => {
    const { db } = dbReturning([
      { ...base, write_offs: [writeOff('358.80', 'SKONTO')] },
    ]);
    const [row] = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(row.reason).toBe('PAID');
  });

  it('omits a partly written-off invoice with an open rest', async () => {
    const { db } = dbReturning([
      { ...base, status: 'ISSUED', write_offs: [writeOff('100.00')] },
    ]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([]);
  });

  it.each([
    ['paid', { status: 'PAID' }, 'PAID'],
    ['cancelled', { status: 'CANCELLED' }, 'CANCELLED'],
    [
      'other entity',
      { status: 'ISSUED', legal_entity_id: 'le2' },
      'OTHER_ENTITY',
    ],
    [
      'foreign currency',
      { status: 'ISSUED', currency: 'USD' },
      'FOREIGN_CURRENCY',
    ],
    [
      'pending payment',
      {
        status: 'ISSUED',
        payments: [
          {
            status: 'PENDING',
            amount: new Prisma.Decimal(10),
            bank_transaction_id: null,
          },
        ],
      },
      'PAYMENT_PENDING',
    ],
  ])('reports a %s invoice', async (_name, patch, reason) => {
    const { db } = dbReturning([{ ...base, ...patch }]);
    const [row] = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(row.reason).toBe(reason);
  });

  it('finds an invoice with a custom number format', async () => {
    const { db, findMany } = dbReturning([
      { ...base, invoice_number: 'AT-2026/0042' },
    ]);
    const [row] = await loadReferencedInvoices(
      db,
      scope('Zahlung AT-2026/0042'),
    );
    expect(row.invoiceNumber).toBe('AT-2026/0042');
    expect(findMany.mock.calls[0][0].where.invoice_number.in).toContain(
      'AT-2026/0042',
    );
  });

  it('does not report a zero-value invoice or one without currency as problems', async () => {
    const { db } = dbReturning([
      { ...base, status: 'ISSUED', total_gross: new Prisma.Decimal(0) },
      { ...base, id: 'i2', status: 'PAID', currency: null },
    ]);
    const rows = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(rows.map(({ reason }) => reason)).toEqual(['PAID']);
  });

  it('omits an open invoice that is a regular suggestion', async () => {
    const { db } = dbReturning([{ ...base, status: 'ISSUED' }]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([]);
  });
});
