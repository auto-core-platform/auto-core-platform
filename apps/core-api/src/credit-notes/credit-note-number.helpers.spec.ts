import { describe, expect, it, vi } from 'vitest';
import type { Prisma } from '@prisma/client';
import { generateCreditNoteNumber } from './credit-note-number.helpers.js';

function createMockTx(options: {
  prefix?: string;
  siteTimezone?: string;
  sequenceCurrent?: number;
  issued?: string[];
}) {
  const settings = {
    id: 'settings-1',
    legal_entity_id: 'entity-1',
    invoice_prefix: 'RE-{YYYY}-',
    next_invoice_number: 1,
    credit_note_prefix: options.prefix ?? 'GS-{YYYY}-',
    lock_date: null,
  };
  const upsert = vi
    .fn()
    .mockResolvedValue({ current: options.sequenceCurrent ?? 1 });
  const issued = options.issued ?? [];
  const tx = {
    site: {
      findFirst: vi.fn().mockResolvedValue({
        timezone: options.siteTimezone ?? 'Europe/Vienna',
      }),
    },
    legalEntityFinanceSettings: {
      findFirst: vi.fn().mockResolvedValue(settings),
      update: vi.fn().mockResolvedValue(settings),
    },
    creditNoteSequence: { upsert },
    creditNote: {
      count: vi.fn(
        ({ where }: { where: { credit_number: string } }) =>
          issued.filter((number) => number === where.credit_number).length,
      ),
      findMany: vi
        .fn()
        .mockResolvedValue(issued.map((credit_number) => ({ credit_number }))),
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, upsert };
}

const issue = (tx: Prisma.TransactionClient, instant: string) =>
  generateCreditNoteNumber(tx, 'tenant-1', new Date(instant), {
    legalEntityId: 'entity-1',
    siteId: 'site-1',
  });

const sequenceKey = (year: number) => ({
  tenant_id: 'tenant-1',
  legal_entity_id: 'entity-1',
  year,
});

describe('generateCreditNoteNumber', () => {
  it.each([
    ['Europe/Vienna', '2026-12-31T23:30:00.000Z', 2027],
    ['Europe/Vienna', '2026-07-15T22:30:00.000Z', 2026],
    ['America/New_York', '2027-01-01T02:00:00.000Z', 2026],
  ])('uses the %s calendar year at %s', async (siteTimezone, instant, year) => {
    const { tx, upsert } = createMockTx({ siteTimezone });

    await expect(issue(tx, instant)).resolves.toBe(`GS-${year}-0001`);
    expect(upsert).toHaveBeenCalledWith({
      where: { tenant_id_legal_entity_id_year: sequenceKey(year) },
      update: { current: { increment: 1 } },
      create: { ...sequenceKey(year), current: 1 },
    });
  });

  it('numbers with the prefix of the legal entity and counts a prefix without {YYYY} without year', async () => {
    const { tx, upsert } = createMockTx({
      prefix: 'GS/',
      sequenceCurrent: 12,
    });

    await expect(issue(tx, '2026-05-01T10:00:00.000Z')).resolves.toBe(
      'GS/0012',
    );
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { ...sequenceKey(0), current: 1 },
      }),
    );
  });

  it('names the taken number and the next free one instead of hitting the unique index', async () => {
    const { tx } = createMockTx({
      sequenceCurrent: 1,
      issued: ['GS-2026-0001', 'GS-2026-0002'],
    });

    await expect(issue(tx, '2026-05-01T10:00:00.000Z')).rejects.toMatchObject({
      response: {
        code: 'CREDIT_NOTE_NUMBER_ALREADY_USED',
        takenNumber: 'GS-2026-0001',
        nextFreeNumber: '3',
      },
    });
  });
});
