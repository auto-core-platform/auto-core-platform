import type { Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';

/**
 * History row for the lock date of a non-primary legal entity (AUT-2891): the primary entity's change is
 * logged by the audit extension through the mirrored tenant row, the other entity rows are not audited.
 */
export async function recordEntityLockDateAudit(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  change: {
    settingsId: string;
    legalEntityId: string;
    before: Date | null;
    after: Date | null;
  },
): Promise<void> {
  const user = TenantContextStorage.getUser();
  if (!user?.tenantId) return;
  const snapshot = (lockDate: Date | null) => ({
    legal_entity_id: change.legalEntityId,
    lock_date: lockDate,
  });
  const data = buildAuditLogCreateData({
    actor: {
      tenantId: user.tenantId,
      user,
      requestMeta: TenantContextStorage.getRequestMeta(),
    },
    model: 'FinanceSettings',
    entityId: change.settingsId,
    action: 'UPDATE',
    before: snapshot(change.before),
    after: snapshot(change.after),
  });
  if (!data) return;
  await tx.auditLog.createMany({
    data: [data as Prisma.AuditLogCreateManyInput],
  });
}
