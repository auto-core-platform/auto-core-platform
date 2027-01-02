import { describe, expect, it, vi } from 'vitest';
import { Prisma, type BankTransaction } from '@prisma/client';
import { loadShortReferences } from './bank-short-reference.js';

const invoice = (invoice_number: string, paid = 0) => ({
  id: invoice_number,
  invoice_number,
  total_gross: new Prisma.Decimal(120),
  credit_notes: [],
  write_offs: [],
  payments: paid
    ? [{ status: 'SETTLED', amount: new Prisma.Decimal(paid) }]
    : [],
});

const scope = {
  transfer: { legal_entity_id: 'entity-1' } as BankTransaction,
  access: {
    tenantId: 'tenant-1',
    userId: 'user-1',
    siteIds: ['site-1'],
    legalEntityIds: ['le-1'],
  },
};

async function load(reference: string, rows: ReturnType<typeof invoice>[]) {
  const findMany = vi.fn<(args: unknown) => Promise<unknown[]>>();
  findMany.mockResolvedValue(rows);
  const db = {
    invoice: { findMany },
  } as unknown as Prisma.TransactionClient;
  const lookup = await loadShortReferences(db, scope, [
    { reference_text: reference },
  ]);
  return { findMany, lookup };
}

describe('loadShortReferences (AUT-2937)', () => {
  it('is unique when one open invoice has the number', async () => {
    const { findMany, lookup } = await load('Rechnung 76', [
      invoice('RE-2026-0076'),
      invoice('RE-2026-0176'),
      invoice('RE-2025-0076', 120),
    ]);
    expect(lookup('Rechnung 76', 'RE-2026-0076')).toBe('UNIQUE');
    expect(lookup('Rechnung 76', 'RE-2026-0176')).toBeUndefined();
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('is ambiguous when several years share the number', async () => {
    const { lookup } = await load('Re 76', [
      invoice('RE-2025-0076'),
      invoice('RE-2026-0076'),
    ]);
    expect(lookup('Re 76', 'RE-2026-0076')).toBe('AMBIGUOUS');
  });

  it('asks the database nothing for a purpose without a short number', async () => {
    const { findMany, lookup } = await load('76', [invoice('RE-2026-0076')]);
    expect(lookup('76', 'RE-2026-0076')).toBeUndefined();
    expect(findMany).not.toHaveBeenCalled();
  });
});
