import type { Prisma } from '@prisma/client';
import { describe, expect, it, vi } from 'vitest';
import {
  lockIntPair,
  lockNamespacedTextKey,
  lockSharedTextKey,
  lockTextKey,
  tryLockTextKey,
} from './advisory-lock.js';

describe('transaction advisory locks', () => {
  const key = "register:tenant:O'Brien";

  it('uses the same bigint key for exclusive and shared locks', async () => {
    const tx = {
      $executeRaw: vi.fn<Prisma.TransactionClient['$executeRaw']>(),
    };
    await lockTextKey(tx, key);
    await lockSharedTextKey(tx, key);
    expect(tx.$executeRaw.mock.calls).toEqual([
      [['SELECT pg_advisory_xact_lock(hashtextextended(', '::text, 0))'], key],
      [
        [
          'SELECT pg_advisory_xact_lock_shared(hashtextextended(',
          '::text, 0))',
        ],
        key,
      ],
    ]);
  });

  it.each([true, false])(
    'returns the non-blocking result %s without retrying',
    async (locked) => {
      const query = vi.fn(async () => [{ locked }]);
      const tx = {
        $queryRaw: query as unknown as Prisma.TransactionClient['$queryRaw'],
      };
      await expect(tryLockTextKey(tx, key)).resolves.toBe(locked);
      expect(query.mock.calls).toEqual([
        [
          [
            'SELECT pg_try_advisory_xact_lock(hashtextextended(',
            '::text, 0)) AS locked',
          ],
          key,
        ],
      ]);
    },
  );

  it('preserves signed int order and the authorization hash namespace', async () => {
    const tx = {
      $executeRaw: vi.fn<Prisma.TransactionClient['$executeRaw']>(),
    };
    await lockIntPair(tx, -42, 17);
    await lockNamespacedTextKey(tx, 17, key);
    expect(tx.$executeRaw.mock.calls).toEqual([
      [['SELECT pg_advisory_xact_lock(', '::int, ', '::int)'], -42, 17],
      [
        ['SELECT pg_advisory_xact_lock(', '::int, hashtext(', '::text))'],
        17,
        key,
      ],
    ]);
  });
});
