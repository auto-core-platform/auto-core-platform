import type { PrismaService } from '../prisma/prisma.service.js';

/** Source of the audit row that marks a customer as erased under GDPR Art. 17 (AUT-2665). */
export const GDPR_ERASURE_AUDIT_SOURCE = 'GDPR_ERASURE';

/**
 * Ids of customers that have a GDPR_ERASURE audit row. Audit rows of these customers written before the field policy
 * may still hold personal data, so reads hide their snapshots and the search skips them until the rows are cleaned.
 * `customerIds` narrows the lookup; omitted, every erased customer of the tenant is returned.
 */
export async function findErasedCustomerIds(
  prisma: Pick<PrismaService, 'auditLog'>,
  tenantId: string,
  customerIds?: readonly string[],
): Promise<Set<string>> {
  if (customerIds && customerIds.length === 0) return new Set();
  const rows = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'Customer',
      source: GDPR_ERASURE_AUDIT_SOURCE,
      ...(customerIds ? { entity_id: { in: [...customerIds] } } : {}),
    },
    select: { entity_id: true },
    distinct: ['entity_id'],
  });
  return new Set(rows.map((row) => row.entity_id));
}
