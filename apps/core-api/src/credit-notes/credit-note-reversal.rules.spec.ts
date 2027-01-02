import { describe, expect, it, vi } from 'vitest';
import { findCreditNoteReversalBlock } from './credit-note-reversal.rules.js';

const creditNote = {
  id: 'cn-1',
  status: 'FINALIZED' as const,
  snapshot: {},
  credit_number: 'GS-1',
  billing_error: false,
  finalized_at: new Date('2026-12-01T10:00:00Z'),
  eInvoiceDocument: null,
};

function check(taxMode: string, writtenOff: boolean) {
  const db = {
    invoiceWriteOff: {
      findFirst: vi.fn().mockResolvedValue(writtenOff ? { id: 'w' } : null),
    },
    invoiceDelivery: { findMany: vi.fn().mockResolvedValue([]) },
    invoiceDownPayment: { findFirst: vi.fn().mockResolvedValue(null) },
  };
  const invoice = {
    id: 'inv-1',
    tenant_id: 't1',
    fully_credited_at: null,
    snapshot: { tax_mode: taxMode },
  };
  const code = findCreditNoteReversalBlock(
    db as never,
    creditNote,
    invoice as never,
  );
  return { db, code };
}

describe('findCreditNoteReversalBlock with a write-off (AUT-4237)', () => {
  it('blocks while a margin car was written off after the credit note', async () => {
    const { db, code } = check('MARGIN_SCHEME', true);

    await expect(code).resolves.toBe('CREDIT_NOTE_REVERSAL_BAD_DEBT');
    expect(db.invoiceWriteOff.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 't1',
          reversed_on: null,
          createdAt: { gt: creditNote.finalized_at },
        }),
      }),
    );
  });

  it.each([
    ['a margin car without a later write-off', 'MARGIN_SCHEME', false],
    ['a written-off invoice with normal VAT', 'STANDARD', true],
  ])('does not block %s', async (_label, taxMode, writtenOff) => {
    await expect(check(taxMode, writtenOff).code).resolves.toBeNull();
  });
});
