import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  DUPLICATE_MAX_GAP_MS,
  DUPLICATE_MIN_GAP_MS,
  ScannerWriteService,
  type ScannerWriteInput,
} from './scanner-write.service.js';

const input: ScannerWriteInput = {
  installationRowId: 'inst-1',
  userId: 'user-1',
  operation: 'TransferArticle',
  catalogItemId: 'item-1',
  quantity: new Prisma.Decimal(2),
  sourceLocationId: 'bin-a',
  targetLocationId: 'bin-b',
};

function setup(earlier: { id: string; committed_at: Date } | null) {
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    scannerWrite: {
      findFirst: vi.fn().mockResolvedValue(earlier),
      create: vi.fn().mockResolvedValue({}),
    },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = { getTenantId: vi.fn().mockResolvedValue('t-1') };
  const service = new ScannerWriteService(
    prisma as never,
    tenantContext as never,
  );
  return { service, tx };
}

describe('ScannerWriteService', () => {
  it('locks, posts, then stores one unflagged row with the ledger group when nothing matches', async () => {
    const { service, tx } = setup(null);
    const order: string[] = [];
    tx.$executeRaw.mockImplementation(async () => order.push('lock'));

    const outcome = await service.record(input, async () => {
      order.push('write');
      return { movementGroupId: 'mg-1' };
    });

    expect(order).toEqual(['lock', 'write']);
    expect(outcome).toEqual({ flagged: false, hint: null });
    expect(tx.scannerWrite.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 't-1',
        movement_group_id: 'mg-1',
        flagged_duplicate: false,
        duplicate_of_id: null,
      }),
    });
  });

  it('looks back between 20 s and 10 min on installation, user and fingerprint', async () => {
    const { service, tx } = setup(null);
    await service.record(input, async () => ({ movementGroupId: 'mg-1' }));

    const where = tx.scannerWrite.findFirst.mock.calls[0][0].where;
    expect(where).toEqual(
      expect.objectContaining({
        scanner_installation_id: 'inst-1',
        user_id: 'user-1',
        fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
      }),
    );
    const span = where.committed_at.lte - where.committed_at.gte;
    expect(span).toBe(DUPLICATE_MAX_GAP_MS - DUPLICATE_MIN_GAP_MS);
  });

  it('flags a match and words the hint in whole minutes', async () => {
    const { service, tx } = setup({
      id: 'w-0',
      committed_at: new Date(Date.now() - 3 * 60_000),
    });

    const outcome = await service.record(input, async () => ({
      movementGroupId: 'mg-2',
    }));

    expect(outcome).toEqual({
      flagged: true,
      hint: 'Gleiche Buchung vor 3 min erfolgreich. Doppelt erfasst?',
    });
    expect(tx.scannerWrite.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        flagged_duplicate: true,
        duplicate_of_id: 'w-0',
      }),
    });
  });

  it('stores nothing when the write fails', async () => {
    const { service, tx } = setup(null);

    await expect(
      service.record(input, () => Promise.reject(new Error('stock'))),
    ).rejects.toThrow('stock');
    expect(tx.scannerWrite.create).not.toHaveBeenCalled();
  });

  it('takes the locks of all targets first, then posts and stores each write of a batch', async () => {
    const { service, tx } = setup(null);
    const order: string[] = [];
    tx.$executeRaw.mockImplementation(async () => order.push('lock'));
    tx.scannerWrite.create.mockImplementation(async () => order.push('store'));
    const other = { ...input, catalogItemId: 'item-2' };

    const outcomes = await service.recordAll([
      {
        input,
        write: async () => {
          order.push('write-1');
          return { movementGroupId: 'mg-1' };
        },
      },
      {
        input: other,
        write: async () => {
          order.push('write-2');
          return { movementGroupId: 'mg-2' };
        },
      },
    ]);

    expect(order).toEqual([
      'lock',
      'lock',
      'write-1',
      'store',
      'write-2',
      'store',
    ]);
    expect(outcomes).toHaveLength(2);
  });

  it('stores none of a batch when one write fails', async () => {
    const { service, tx } = setup(null);

    await expect(
      service.recordAll([
        { input, write: async () => ({ movementGroupId: 'mg-1' }) },
        { input, write: () => Promise.reject(new Error('over open')) },
      ]),
    ).rejects.toThrow('over open');
    // The first row was written inside the transaction that now rolls back as a whole.
    expect(tx.scannerWrite.create).toHaveBeenCalledTimes(1);
  });
});
