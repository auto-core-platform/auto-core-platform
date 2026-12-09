import type { Prisma } from '@prisma/client';

export const BANK_IGNORE_EVENT = 'bank_reconciliation.ignore';

export type BankIgnoreInfo = {
  reason: string | null;
  by: string | null;
  at: Date;
};

/** Latest manual-ignore audit event per transaction (reason, actor, time). Tenant-scoped. */
export async function loadBankIgnoreInfo(
  db: Pick<Prisma.TransactionClient, 'auditLog'>,
  tenantId: string,
  transactionIds: string[],
): Promise<Map<string, BankIgnoreInfo>> {
  const result = new Map<string, BankIgnoreInfo>();
  if (transactionIds.length === 0) return result;
  const events = await db.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'BankTransaction',
      entity_id: { in: transactionIds },
      after: { path: ['event'], equals: BANK_IGNORE_EVENT },
    },
    orderBy: { occurred_at: 'desc' },
    select: {
      entity_id: true,
      actor_email: true,
      occurred_at: true,
      after: true,
    },
  });
  for (const event of events) {
    if (result.has(event.entity_id)) continue;
    const after = event.after as { reason?: unknown } | null;
    result.set(event.entity_id, {
      reason: typeof after?.reason === 'string' ? after.reason : null,
      by: event.actor_email,
      at: event.occurred_at,
    });
  }
  return result;
}
