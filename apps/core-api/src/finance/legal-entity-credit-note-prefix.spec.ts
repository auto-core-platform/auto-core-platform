import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { ensureLegalEntityFinanceSettings } from './legal-entity-finance-settings.helpers.js';

type Row = {
  invoice_prefix: string;
  credit_note_prefix: string;
  delivery_note_prefix?: string;
};

function createDb(others: Row[], countsCreditNotes: boolean) {
  const created: Row[] = [];
  const db = {
    legalEntityFinanceSettings: {
      findFirst: vi.fn(() => created[0] ?? null),
      findMany: vi.fn().mockResolvedValue(others),
      createMany: vi.fn(({ data }: { data: Row[] }) => created.push(...data)),
    },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    creditNoteSequence: {
      findFirst: vi
        .fn()
        .mockResolvedValue(countsCreditNotes ? { id: 'seq' } : null),
    },
  };
  return db as unknown as Prisma.TransactionClient;
}

const settingsFor = (others: Row[], countsCreditNotes = false) =>
  ensureLegalEntityFinanceSettings(
    createDb(others, countsCreditNotes),
    'tenant-1',
    'entity-1',
  );

const prefixFor = async (others: Row[], countsCreditNotes = false) =>
  (await settingsFor(others, countsCreditNotes)).credit_note_prefix;

describe('credit note prefix of a new legal entity (AUT-2948)', () => {
  it('starts with GS-{YYYY}- for a new business', async () => {
    await expect(prefixFor([])).resolves.toBe('GS-{YYYY}-');
  });

  it('takes the next rank when another series already uses the prefix', async () => {
    await expect(
      prefixFor([
        { invoice_prefix: 'RE-{YYYY}-', credit_note_prefix: 'GS-{YYYY}-' },
        { invoice_prefix: 'GS2-{YYYY}-', credit_note_prefix: 'CN-{YYYY}-' },
      ]),
    ).resolves.toBe('GS3-{YYYY}-');
  });

  it('keeps CN- for an entity that already counts credit notes', async () => {
    await expect(prefixFor([], true)).resolves.toBe('CN-{YYYY}-');
  });
});

describe('delivery note prefix of a new legal entity (AUT-4530)', () => {
  it('starts with LS-{YYYY}- and gives the second entity LS2-{YYYY}-', async () => {
    expect((await settingsFor([])).delivery_note_prefix).toBe('LS-{YYYY}-');
    const second = await settingsFor([
      {
        invoice_prefix: 'RE-{YYYY}-',
        credit_note_prefix: 'GS-{YYYY}-',
        delivery_note_prefix: 'LS-{YYYY}-',
      },
    ]);
    expect(second.delivery_note_prefix).toBe('LS2-{YYYY}-');
  });
});
