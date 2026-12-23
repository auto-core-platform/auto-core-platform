import type { Prisma } from '@prisma/client';

/**
 * Whether the site about to be created is the tenant's first one and therefore
 * its default site (AUT-4345). Holds a per-tenant lock until the transaction
 * ends, so parallel first creations cannot both claim the mark. A tenant with
 * sites keeps what it has: its oldest site stays the default even if unmarked.
 */
export async function claimsDefaultSite(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<boolean> {
  const executeRaw = tx['$executeRaw'].bind(tx) as (
    query: TemplateStringsArray,
    ...values: unknown[]
  ) => Promise<unknown>;
  const key = `default_site:${tenantId}`;
  await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
  const existing = await tx.site.findFirst({
    where: { tenant_id: tenantId },
    select: { id: true },
  });
  return !existing;
}
