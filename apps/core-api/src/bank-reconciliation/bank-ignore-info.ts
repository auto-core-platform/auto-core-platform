import type { Prisma } from '@prisma/client';
import { BANK_FILED_AS, type BankFiledAs } from './bank-customer-money.js';
import {
  BANK_USER_NAME_SELECT,
  userDisplayName,
} from './bank-user-display-name.js';

export const BANK_IGNORE_EVENT = 'bank_reconciliation.ignore';

export type BankIgnoreInfo = {
  reason: string | null;
  /** Set when the credit was settled because a return debit took it back (AUT-2912). */
  returnDebitId: string | null;
  /** Set when the credit was filed under an open item of the previous system (AUT-2978). */
  legacyDocNo: string | null;
  /** AUT-2925: set when the credit was kept as customer credit or as a supplier bonus. */
  filedAs: BankFiledAs | null;
  by: string | null;
  at: Date;
};

/** Latest manual-ignore audit event per transaction (reason, actor, time). Tenant-scoped. */
export async function loadBankIgnoreInfo(
  db: Pick<Prisma.TransactionClient, 'auditLog' | 'user'>,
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
      actor_user_id: true,
      occurred_at: true,
      after: true,
    },
  });
  const actorIds = [
    ...new Set(
      events.flatMap((event) =>
        event.actor_user_id ? [event.actor_user_id] : [],
      ),
    ),
  ];
  const actors =
    actorIds.length === 0
      ? []
      : await db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, ...BANK_USER_NAME_SELECT },
        });
  const actorById = new Map(actors.map((user) => [user.id, user]));
  for (const event of events) {
    if (result.has(event.entity_id)) continue;
    const after = event.after as {
      reason?: unknown;
      returnDebitId?: unknown;
      legacyDocNo?: unknown;
      filedAs?: unknown;
    } | null;
    result.set(event.entity_id, {
      reason: typeof after?.reason === 'string' ? after.reason : null,
      returnDebitId:
        typeof after?.returnDebitId === 'string' ? after.returnDebitId : null,
      legacyDocNo:
        typeof after?.legacyDocNo === 'string' ? after.legacyDocNo : null,
      filedAs: BANK_FILED_AS.find((kind) => kind === after?.filedAs) ?? null,
      by:
        userDisplayName(
          event.actor_user_id ? actorById.get(event.actor_user_id) : null,
        ) ?? event.actor_email,
      at: event.occurred_at,
    });
  }
  return result;
}
