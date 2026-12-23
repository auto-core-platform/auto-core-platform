import { AuditLogAction, PaymentMethod, PaymentStatus } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { userDisplayName } from './settlement.mapper.js';

type HistoryRow = {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
};

/** AUT-3319: who reversed the cash/card rows of a payment history, from the audit entry of the Storno. */
export async function loadReversalActorNames(
  prisma: PrismaService,
  tenantId: string,
  rows: readonly HistoryRow[],
): Promise<Map<string, string>> {
  const ids = rows
    .filter(
      (row) =>
        row.status === PaymentStatus.REVERSED &&
        (row.method === PaymentMethod.CASH ||
          row.method === PaymentMethod.CARD),
    )
    .map((row) => row.id);
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const entries = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: 'Payment',
      entity_id: { in: ids },
      action: AuditLogAction.UPDATE,
    },
    select: { entity_id: true, actor_user_id: true },
  });
  const users = await prisma.user.findMany({
    where: {
      id: { in: entries.flatMap((entry) => entry.actor_user_id ?? []) },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  for (const entry of entries) {
    const name = userDisplayName(
      users.find((user) => user.id === entry.actor_user_id) ?? null,
    );
    if (name) names.set(entry.entity_id, name);
  }
  return names;
}
