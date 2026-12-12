import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

type BoundExecuteRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/** Advisory-lock namespace (first int of the two-int key) for catalogue activations. */
export const CATALOGUE_ACTIVATION_LOCK_NAMESPACE = 0x0a_08_68;

function catalogueActivationLockKeys(
  tenantId: string,
  siteId: string,
  sourceKind: string,
): [number, number] {
  const digest = createHash('sha256')
    .update(
      `inspection-catalogue-activate:${tenantId}:${siteId}:${sourceKind}`,
      'utf8',
    )
    .digest();
  return [CATALOGUE_ACTIVATION_LOCK_NAMESPACE, digest.readInt32BE(0)];
}

/**
 * Serializes activations per tenant, site and source kind (AUT-2244).
 * Transaction-scoped: released on commit and rollback. Take it before any read.
 */
export async function acquireCatalogueActivationLock(
  tx: Pick<Prisma.TransactionClient, '$executeRaw'>,
  tenantId: string,
  siteId: string,
  sourceKind: string,
): Promise<void> {
  const [key1, key2] = catalogueActivationLockKeys(
    tenantId,
    siteId,
    sourceKind,
  );
  const executeRaw = tx['$executeRaw'].bind(tx) as BoundExecuteRaw;
  await executeRaw`SELECT pg_advisory_xact_lock(${key1}::int, ${key2}::int)`;
}
