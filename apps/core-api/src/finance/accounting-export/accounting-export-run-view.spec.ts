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
  const member = (
    id: string,
    firstName: string | null,
    lastName: string | null,
    employeeName?: string,
  ) => ({
    user: {
      id,
      firebaseUid: `uid-${id}`,
      email: `${id}@example.com`,
      firstName,
      lastName,
      employees: employeeName
        ? [{ tenant_id: 'tenant-1', name: employeeName }]
        : [],
    },
  });

  it('prefers the employee name, then first and last name, and never an address', async () => {
    const findMany = finder([
      member('u1', 'Ada', 'Admin', 'Ada Werkstatt'),
      member('u2', 'Berta', 'Buch'),
      member('u3', null, null),
    ]);

    const names = await loadCreatorNames(
      { tenantMember: { findMany } } as never,
      'tenant-1',
      ['u1', 'u2', 'u3', null].map((id) => ({ created_by_user_id: id })),
    );

    expect(names.get('u1')).toBe('Ada Werkstatt');
    expect(names.get('u2')).toBe('Berta Buch');
    expect(names.has('u3')).toBe(false);
    expect([...names.values()].join()).not.toContain('@');
    expect(findMany.mock.calls[0]?.[0].where.tenant_id).toBe('tenant-1');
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
      vendorCreditNote: {
        findMany: finder([
          { id: 'v', total_amount: new Prisma.Decimal('12.00') },
        ]),
      },
      invoiceWriteOff: {
        findMany: finder([
          { id: 'w', amount: new Prisma.Decimal('51.30') },
          { id: 'x', amount: new Prisma.Decimal('2') },
        ]),
      },
    };
  }

  const manifest = [
    manifestEntry('i', 'INVOICE'),
    manifestEntry('c', 'CREDIT_NOTE'),
    manifestEntry('p', 'PURCHASE_INVOICE'),
    manifestEntry('v', 'VENDOR_CREDIT_NOTE'),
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
      '12.00',
      null,
    ]);
    expect(result.grossTotal).toBe('62.10');
    for (const model of Object.values(prisma)) {
      expect(model.findMany.mock.calls[0]?.[0].where.tenant_id).toBe(
        'tenant-1',
      );
    }
  });

  it('shows the counter document of a reversal with a positive amount (AUT-2954)', async () => {
    const prisma = prismaWith([]);

    const result = await loadRunDocuments(prisma as never, 'tenant-1', [
      manifestEntry('c', 'CREDIT_NOTE'),
      manifestEntry('c:reversal', 'CREDIT_NOTE_REVERSAL'),
    ]);

    expect(result.documents.map((document) => document.grossTotal)).toEqual([
      '-20.10',
      '20.10',
    ]);
    expect(result.grossTotal).toBe('0.00');
    expect(prisma.creditNote.findMany.mock.calls[1]?.[0].where.id).toEqual({
      in: ['c'],
    });
  });

  it('signs a write-off and the counter booking and keeps the run total (AUT-2915)', async () => {
    const prisma = prismaWith([
      { id: 'i', snapshot: { total_gross: '100.40' } },
    ]);

    const result = await loadRunDocuments(prisma as never, 'tenant-1', [
      manifestEntry('i', 'INVOICE'),
      manifestEntry('w', 'WRITE_OFF'),
      manifestEntry('x:reversal', 'WRITE_OFF'),
    ]);

    expect(result.documents.map((document) => document.grossTotal)).toEqual([
      '100.40',
      '-51.30',
      '2.00',
    ]);
    expect(result.grossTotal).toBe('51.10');
    expect(prisma.invoiceWriteOff.findMany.mock.calls[0]?.[0].where).toEqual({
      tenant_id: 'tenant-1',
      id: { in: ['w', 'x'] },
    });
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
