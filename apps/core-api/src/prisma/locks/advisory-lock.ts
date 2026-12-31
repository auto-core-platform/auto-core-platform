import type { Prisma } from '@prisma/client';

type LockTransaction = Pick<Prisma.TransactionClient, '$executeRaw'>;

/**
 * Use the caller's open transaction. PostgreSQL releases these locks on commit
 * or rollback. Callers own the key format and acquisition order. Keep the
 * bigint and two-int key spaces distinct, including during rolling deploys.
 */
export async function lockTextKey(
  tx: LockTransaction,
  key: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- PostgreSQL transaction lock on a bound key, no table access.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
}

export async function lockSharedTextKey(
  tx: LockTransaction,
  key: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- Shared counterpart of lockTextKey, no table access.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}::text, 0))`;
}

export async function tryLockTextKey(
  tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  key: string,
): Promise<boolean> {
  // eslint-disable-next-line no-restricted-syntax -- Non-blocking counterpart of lockTextKey, no table access.
  const [result] = await tx.$queryRaw<
    { locked: boolean }[]
  >`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}::text, 0)) AS locked`;
  return result.locked;
}

export async function lockIntPair(
  tx: LockTransaction,
  first: number,
  second: number,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- PostgreSQL two-int transaction lock, both keys bound.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${first}::int, ${second}::int)`;
}

export async function lockNamespacedTextKey(
  tx: LockTransaction,
  namespace: number,
  key: string,
): Promise<void> {
  // eslint-disable-next-line no-restricted-syntax -- ADR-0034 requires hashtext in the second int slot.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${namespace}::int, hashtext(${key}::text))`;
}
