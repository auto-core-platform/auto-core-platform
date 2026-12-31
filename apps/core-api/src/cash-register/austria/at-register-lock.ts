import { tryLockTextKey } from '../../prisma/locks/advisory-lock.js';
import type { Prisma } from '@prisma/client';

/**
 * AUT-4499: one request per Austrian register signs at a time, until its transaction ends.
 * Only an advisory lock: it reads no table. `false` while another request holds it.
 */
export async function tryLockRegister(
  tx: Prisma.TransactionClient,
  registerId: string,
): Promise<boolean> {
  const key = `at-register:${registerId}`;
  return tryLockTextKey(tx, key);
}
