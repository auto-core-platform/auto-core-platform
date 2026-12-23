import { describe, expect, it } from '@jest/globals';
import { Prisma } from '@prisma/client';
import {
  assertQueuedEntryIsCurrent,
  clampQueuedCountedAt,
  isConcurrentReplay,
} from './inventory-count-entry-replay.js';

const now = new Date('2026-03-01T10:00:00.000Z');
const id = '0b6f4c1e-2a53-4f0e-9a7e-2f2b5c9d1a11';
const at = (offsetMs: number) =>
  new Date(now.getTime() + offsetMs).toISOString();

describe('queued inventory count entries (AUT-3167)', () => {
  it('counts a slightly fast device clock as now', () => {
    expect(
      clampQueuedCountedAt(
        { quantity: 1, clientEntryId: id, countedAt: at(60_000) },
        now,
      ),
    ).toBe(at(0));
  });

  it('leaves past, far-future and unqueued timestamps to the range check', () => {
    for (const countedAt of [at(-60_000), at(3_600_000)]) {
      expect(
        clampQueuedCountedAt(
          { quantity: 1, clientEntryId: id, countedAt },
          now,
        ),
      ).toBe(countedAt);
    }
    expect(
      clampQueuedCountedAt({ quantity: 1, countedAt: at(60_000) }, now),
    ).toBe(at(60_000));
  });

  it('treats a unique violation as a replay only for keyed entries', () => {
    const error = new Prisma.PrismaClientKnownRequestError('duplicate', {
      code: 'P2002',
      clientVersion: 'test',
    });
    expect(isConcurrentReplay(error, { quantity: 1, clientEntryId: id })).toBe(
      true,
    );
    expect(isConcurrentReplay(error, { quantity: 1 })).toBe(false);
    expect(
      isConcurrentReplay(new Error('x'), { quantity: 1, clientEntryId: id }),
    ).toBe(false);
  });

  it('refuses a queued entry that is older than the line’s count or recount request', async () => {
    const access = { tenantId: 't', siteId: 's' };
    const tx = (newer: boolean) =>
      ({
        inventoryCountEntry: {
          findFirst: () => Promise.resolve(newer ? { id: 'e' } : null),
        },
      }) as unknown as Prisma.TransactionClient;
    const line = { id: 'l', recount_requested: false, updatedAt: now };
    const older = { queued: true, countedAt: new Date(at(-60_000)) };
    const outdated = {
      response: { code: 'INVENTORY_COUNT_ENTRY_OUTDATED' },
    };

    await expect(
      assertQueuedEntryIsCurrent(tx(true), access, line, older),
    ).rejects.toMatchObject(outdated);
    await expect(
      assertQueuedEntryIsCurrent(
        tx(false),
        access,
        { ...line, recount_requested: true },
        older,
      ),
    ).rejects.toMatchObject(outdated);
    await expect(
      assertQueuedEntryIsCurrent(tx(false), access, line, older),
    ).resolves.toBeUndefined();
    await expect(
      assertQueuedEntryIsCurrent(tx(true), access, line, {
        countedAt: older.countedAt,
      }),
    ).resolves.toBeUndefined();
  });
});
