import type { Prisma } from '@prisma/client';

type BoundQueryRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<{ locked: boolean }[]>;

/**
 * AUT-4499: one request per Austrian register signs at a time, until its transaction ends.
 * Only an advisory lock: it reads no table. `false` while another request holds it.
 */
export async function tryLockRegister(
  tx: Prisma.TransactionClient,
  registerId: string,
): Promise<boolean> {
  const queryRaw = tx['$queryRaw'].bind(tx) as BoundQueryRaw;
  const key = `at-register:${registerId}`;
  const [lock] =
    await queryRaw`SELECT pg_try_advisory_xact_lock(hashtextextended(${key}::text, 0)) AS locked`;
  return lock.locked;
}
