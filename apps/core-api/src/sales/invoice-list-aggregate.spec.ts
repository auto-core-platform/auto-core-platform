import { describe, expect, it, jest } from '@jest/globals';
import {
  CreditNoteStatus,
  InvoiceStatus,
  PaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  aggregateInvoices,
  loadInvoiceAggregateRows,
} from './invoice-list-aggregate.js';
import { InvoiceListService } from './invoice-list.service.js';
import type { InvoiceReadScopeService } from './invoice-read-scope.service.js';
import type { ScopeContextSnapshotService } from '../auth/scope-context/scope-context-snapshot.service.js';

const gross = (value: string) => new Prisma.Decimal(value);

describe('aggregateInvoices (AUT-2850)', () => {
  it('sums every row and groups by status, with payments and credit notes deducted', () => {
    const result = aggregateInvoices([
      {
        status: InvoiceStatus.ISSUED,
        total_gross: gross('100.10'),
        payments: [{ status: PaymentStatus.SETTLED, amount: '40.00' }],
      },
      {
        status: InvoiceStatus.ISSUED,
        total_gross: gross('50.20'),
        credit_notes: [
          { status: CreditNoteStatus.FINALIZED, total_gross: '50.20' },
        ],
      },
      { status: InvoiceStatus.FINALIZED, total_gross: gross('10.00') },
    ]);

    expect(result).toEqual({
      count: 3,
      total_gross: '160.30',
      outstanding_amount: '70.10',
      groups: [
        {
          status: 'FINALIZED',
          count: 1,
          total_gross: '10.00',
          outstanding_amount: '10.00',
        },
        {
          status: 'ISSUED',
          count: 2,
          total_gross: '150.30',
          outstanding_amount: '60.10',
        },
      ],
    });
  });

  it('counts drafts and cancelled invoices without an open amount', () => {
    const result = aggregateInvoices([
      { status: InvoiceStatus.DRAFT, total_gross: gross('5.00') },
      { status: InvoiceStatus.CANCELLED, total_gross: gross('7.00') },
    ]);

    expect(result.total_gross).toBe('12.00');
    expect(result.outstanding_amount).toBe('0.00');
    expect(result.count).toBe(2);
  });

  it('returns zeros and no groups for no match', () => {
    expect(aggregateInvoices([])).toEqual({
      count: 0,
      total_gross: '0.00',
      outstanding_amount: '0.00',
      groups: [],
    });
  });
});

describe('loadInvoiceAggregateRows (AUT-4935)', () => {
  it('counts an invoice once when several filters or partial queries return it', async () => {
    const row = (id: string) => ({
      id,
      status: InvoiceStatus.ISSUED,
      total_gross: gross('10.00'),
    });
    const noSums = { groupBy: jest.fn(() => Promise.resolve([])) };
    const tx = {
      invoice: {
        findMany: () => Promise.resolve([row('a'), row('b'), row('a')]),
      },
      payment: noSums,
      creditNote: noSums,
      invoiceWriteOff: noSums,
    } as unknown as Parameters<typeof loadInvoiceAggregateRows>[0];

    const rows = await loadInvoiceAggregateRows(tx, 'tenant-1', [{}, {}]);

    expect(rows).toHaveLength(2);
    expect(aggregateInvoices(rows).total_gross).toBe('20.00');
  });
});

describe('InvoiceListService.aggregate (AUT-4935)', () => {
  it('binds the number hits of a search in blocks and still counts all of them', async () => {
    const hits = Array.from({ length: 20_001 }, (_, index) => ({
      id: `id-${index}`,
      invoice_number: `RE-26-${index}`,
      draft_number: null,
      status: InvoiceStatus.ISSUED,
      total_gross: gross('1.00'),
    }));
    const blockSizes: number[] = [];
    const findMany = jest.fn(({ where }: { where: unknown }) => {
      const ids = /"in":(\["id-[^\]]*\])/.exec(JSON.stringify(where))?.[1];
      if (!ids) return Promise.resolve(hits);
      const block = new Set(JSON.parse(ids) as string[]);
      blockSizes.push(block.size);
      return Promise.resolve(hits.filter((hit) => block.has(hit.id)));
    });
    const noSums = { groupBy: () => Promise.resolve([]) };
    const tx = {
      invoice: { findMany },
      payment: noSums,
      creditNote: noSums,
      invoiceWriteOff: noSums,
    };
    const service = new InvoiceListService(
      {
        read: (
          _header: unknown,
          _operation: unknown,
          read: (snapshot: unknown) => unknown,
        ) => read({ tx, tenantId: 'tenant-1' }),
      } as unknown as ScopeContextSnapshotService,
      {
        siteWhere: () => Promise.resolve({}),
      } as unknown as InvoiceReadScopeService,
    );

    const totals = await service.aggregate({ search: 're26' });

    expect(blockSizes).toEqual([10_000, 10_000, 1]);
    expect(totals).toMatchObject({ count: 20_001, total_gross: '20001.00' });
  });
});
