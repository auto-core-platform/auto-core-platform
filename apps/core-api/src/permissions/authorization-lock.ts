import type { Prisma } from '@prisma/client';

/**
 * ADR-0034 §4: dedicated advisory-lock namespace (first int of the two-int key) for authorization writers.
 * The second int is `hashtext(tenant_id)`, stable per tenant.
 */
export const AUTHORIZATION_ADVISORY_LOCK_NAMESPACE = 0x0a_08_67;

export type AuthorizationLockClient = Pick<
  Prisma.TransactionClient,
  '$executeRaw'
>;

type BoundExecuteRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/**
 * The one lock every authorization writer takes (legacy role/activation writes, shadow sync, backfill, and
 * later role and assignment writers). Transaction-scoped: Postgres releases it on commit and rollback, no
 * session lock is used. Take it on the transaction client BEFORE reading authorization state or locking
 * dependent rows. It is re-entrant within one transaction. No external calls while it is held.
 * Never `FOR UPDATE` the tenant row instead: that would contend with unrelated tenant foreign-key writes.
 * Ordinary invoice, inventory and import writes do not call this.
 */
export async function acquireTenantAuthorizationLock(
  tx: AuthorizationLockClient,
  tenantId: string,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as BoundExecuteRaw;
  await executeRaw`SELECT pg_advisory_xact_lock(${AUTHORIZATION_ADVISORY_LOCK_NAMESPACE}::int, hashtext(${tenantId}::text))`;
}
