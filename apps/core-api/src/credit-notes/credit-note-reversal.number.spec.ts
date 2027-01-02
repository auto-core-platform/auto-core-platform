import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { generateCreditNoteReversalNumber } from './credit-note-reversal.number.js';

function fakeTx(prefix: string, takenCounts: number[] = [0]) {
  let current = 0;
  return {
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue({ id: 'settings-1' }),
      update: vi.fn().mockResolvedValue({ credit_note_prefix: prefix }),
    },
    creditNoteSequence: {
      upsert: vi.fn(() =>
        Promise.resolve({ reversal_current: (current += 1) }),
      ),
    },
    creditNote: {
      count: vi.fn(() => Promise.resolve(takenCounts.shift() ?? 0)),
    },
  };
}

const generate = (tx: ReturnType<typeof fakeTx>, entity = 'le-2') =>
  generateCreditNoteReversalNumber(
    tx as unknown as Prisma.TransactionClient,
    'tenant-1',
    entity,
    2026,
  );

describe('generateCreditNoteReversalNumber (AUT-2954)', () => {
  it('counts per legal entity and year, with the prefix of that entity', async () => {
    const tx = fakeTx('GS2-{YYYY}-');

    await expect(generate(tx)).resolves.toBe('ST-GS2-2026-0001');

    expect(tx.creditNoteSequence.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id_legal_entity_id_year: {
            tenant_id: 'tenant-1',
            legal_entity_id: 'le-2',
            year: 2026,
          },
        },
        update: { reversal_current: { increment: 1 } },
      }),
    );
  });

  it('keeps one running counter for a prefix without a year', async () => {
    const tx = fakeTx('GS-');

    await expect(generate(tx)).resolves.toBe('ST-GS-0001');

    expect(tx.creditNoteSequence.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ year: 0 }),
      }),
    );
  });

  it('counts past a number another entity already used with that prefix', async () => {
    const tx = fakeTx('GS-{YYYY}-', [1, 0]);

    await expect(generate(tx)).resolves.toBe('ST-GS-2026-0002');
  });
});
