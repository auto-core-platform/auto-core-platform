import type { Prisma } from '@prisma/client';

const NUMBER_PREFIX = 'TS-';
const NUMBER_DIGITS = 6;

/** TS-000042; wider than six digits once a tenant passes 999999 sets. */
export function formatTyreSetNumber(sequence: number): string {
  return `${NUMBER_PREFIX}${String(sequence).padStart(NUMBER_DIGITS, '0')}`;
}

/**
 * Next TS-NNNNNN for the tenant. The counter only grows (atomic upsert increment),
 * so numbers are never reused, even after a set is deleted.
 */
export async function allocateTyreSetNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<string> {
  const sequence = await tx.tyreSetSequence.upsert({
    where: { tenant_id: tenantId },
    update: { current: { increment: 1 } },
    create: { tenant_id: tenantId, current: 1 },
  });
  return formatTyreSetNumber(sequence.current);
}
