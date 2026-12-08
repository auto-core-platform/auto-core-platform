import { Prisma } from '@prisma/client';
import type { BankTransaction } from '@prisma/client';
import {
  extractInvoiceNumbers,
  loadReferencedInvoices,
} from './bank-referenced-invoices.js';

const transfer = (reference: string | null) =>
  ({
    tenant_id: 't1',
    legal_entity_id: 'le1',
    reference_text: reference,
  }) as unknown as BankTransaction;

function dbReturning(rows: unknown[]) {
  const findMany = jest.fn().mockResolvedValue(rows);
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
  payments: [] as { status: string; amount: Prisma.Decimal }[],
};

describe('extractInvoiceNumbers', () => {
  it('finds unique upper-cased numbers and ignores other text', () => {
    expect(
      extractInvoiceNumbers(
        're-2026-0009 Anzahlung, RE-2026-0009 und AB-2026-123',
      ),
    ).toEqual(['RE-2026-0009', 'AB-2026-123']);
  });

  it('returns nothing for empty or number-less references', () => {
    expect(extractInvoiceNumbers(null)).toEqual([]);
    expect(extractInvoiceNumbers('Miete Dezember')).toEqual([]);
    expect(extractInvoiceNumbers('XRE-2026-0009-1')).toEqual([]);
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
        payments: [{ status: 'PENDING', amount: new Prisma.Decimal(10) }],
      },
      'PAYMENT_PENDING',
    ],
  ])('reports a %s invoice', async (_name, patch, reason) => {
    const { db } = dbReturning([{ ...base, ...patch }]);
    const [row] = await loadReferencedInvoices(db, scope('RE-2026-0009'));
    expect(row.reason).toBe(reason);
  });

  it('omits an open invoice that is a regular suggestion', async () => {
    const { db } = dbReturning([{ ...base, status: 'ISSUED' }]);
    expect(await loadReferencedInvoices(db, scope('RE-2026-0009'))).toEqual([]);
  });
});
