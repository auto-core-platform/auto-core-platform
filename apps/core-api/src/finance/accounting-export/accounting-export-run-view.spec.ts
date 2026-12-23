import { describe, expect, it, jest } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  loadCreatorNames,
  loadRunDocuments,
} from './accounting-export-run-view.js';

type Query = { where: { tenant_id: string; id?: { in: string[] } } };
const finder = (rows: unknown[]) =>
  jest.fn<(query: Query) => Promise<unknown[]>>().mockResolvedValue(rows);

function manifestEntry(id: string, kind: string) {
  return { id, kind, number: `NR-${id}`, date: '2025-11-10' };
}

describe('loadCreatorNames (AUT-2893)', () => {
  it('returns name, else e-mail, only for members of the tenant', async () => {
    const findMany = finder([
      {
        user_id: 'u1',
        user: { firstName: 'Ada', lastName: 'Admin', email: 'a@example.com' },
      },
      {
        user_id: 'u2',
        user: { firstName: null, lastName: null, email: 'b@example.com' },
      },
    ]);

    const names = await loadCreatorNames(
      { tenantMember: { findMany } } as never,
      'tenant-1',
      ['u1', 'u1', 'u2', 'gone', null].map((id) => ({
        created_by_user_id: id,
      })),
    );

    expect([...names]).toEqual([
      ['u1', 'Ada Admin'],
      ['u2', 'b@example.com'],
    ]);
    expect(findMany.mock.calls[0]?.[0].where).toEqual({
      tenant_id: 'tenant-1',
      user_id: { in: ['u1', 'u2', 'gone'] },
    });
  });

  it('does not query when no run has a creator', async () => {
    const findMany = finder([]);

    const names = await loadCreatorNames(
      { tenantMember: { findMany } } as never,
      'tenant-1',
      [{ created_by_user_id: null }],
    );

    expect(names.size).toBe(0);
    expect(findMany).not.toHaveBeenCalled();
  });
});

describe('loadRunDocuments (AUT-2893)', () => {
  function prismaWith(invoices: unknown[]) {
    return {
      invoice: { findMany: finder(invoices) },
      creditNote: {
        findMany: finder([{ id: 'c', snapshot: { total_gross: '20.10' } }]),
      },
      purchaseInvoice: {
        findMany: finder([
          { id: 'p', total_amount: new Prisma.Decimal('30.20') },
        ]),
      },
    };
  }

  const manifest = [
    manifestEntry('i', 'INVOICE'),
    manifestEntry('c', 'CREDIT_NOTE'),
    manifestEntry('p', 'PURCHASE_INVOICE'),
    manifestEntry('s', 'STOCK_ADJUSTMENT'),
  ];

  it('signs the amounts, sums them and scopes every read to the tenant', async () => {
    const prisma = prismaWith([
      { id: 'i', snapshot: { total_gross: '100.40' } },
    ]);

    const result = await loadRunDocuments(
      prisma as never,
      'tenant-1',
      manifest,
    );

    expect(result.documents.map((document) => document.grossTotal)).toEqual([
      '100.40',
      '-20.10',
      '-30.20',
      null,
    ]);
    expect(result.grossTotal).toBe('50.10');
    for (const model of Object.values(prisma)) {
      expect(model.findMany.mock.calls[0]?.[0].where.tenant_id).toBe(
        'tenant-1',
      );
    }
  });

  it('reports no sum when an amount cannot be read, instead of a wrong one', async () => {
    const result = await loadRunDocuments(
      prismaWith([]) as never,
      'tenant-1',
      manifest,
    );

    expect(result.grossTotal).toBeNull();
  });

  it.each([[[]], [{}], [[manifestEntry('s', 'STOCK_ADJUSTMENT')]]])(
    'reports no sum without documents that carry an amount (%j)',
    async (input) => {
      const result = await loadRunDocuments(
        prismaWith([]) as never,
        'tenant-1',
        input,
      );

      expect(result.grossTotal).toBeNull();
    },
  );
});
