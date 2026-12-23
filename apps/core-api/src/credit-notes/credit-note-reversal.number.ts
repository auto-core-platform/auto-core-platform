import type { Prisma } from '@prisma/client';

/** AUT-2954: the reversal documents count on their own (CNR-YYYY-NNNN), next to the CN counter. */
export async function generateCreditNoteReversalNumber(
  tx: Prisma.TransactionClient,
  tenantId: string,
  year: number,
): Promise<string> {
  const sequence = await tx.creditNoteSequence.upsert({
    where: { tenant_id_year: { tenant_id: tenantId, year } },
    update: { reversal_current: { increment: 1 } },
    create: { tenant_id: tenantId, year, reversal_current: 1 },
  });
  return `CNR-${year}-${sequence.reversal_current.toString().padStart(4, '0')}`;
}
