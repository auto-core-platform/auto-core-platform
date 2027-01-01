import { AuditLogAction, type Prisma } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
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

/** Who moves a lock or closing date, and when: stored on the company's row for the state of the month (AUT-4901). */
export function periodChangeStamp() {
  return {
    period_changed_at: new Date(),
    period_changed_by_user_id: TenantContextStorage.getUser()?.userId ?? null,
  };
}

type DateChange = { before: Date | null; after: Date | null };

/**
 * History entry of a closing date or an unlock: person and time come from the request, old and new date, reason and
 * legal entity are written here.
 */
export async function recordPeriodChange(
  tx: Prisma.TransactionClient,
  audit: Pick<AuditService, 'recordTenantMutation'>,
  change: {
    tenantId: string;
    legalEntityId: string;
    settingsId: string;
    dates: { lock_date?: DateChange; closing_date?: DateChange };
    reason?: Record<string, string>;
  },
): Promise<void> {
  const entity = await tx.legalEntity.findFirstOrThrow({
    where: { id: change.legalEntityId, tenant_id: change.tenantId },
    select: { name: true },
  });
  const texts = { ...change.reason, legal_entity_name: entity.name };
  const diff: Record<string, { before: string | null; after: string | null }> =
    {};
  for (const [field, { before, after }] of Object.entries(change.dates)) {
    diff[field] = {
      before: before?.toISOString() ?? null,
      after: after?.toISOString() ?? null,
    };
  }
  const before = Object.fromEntries(
    Object.entries(diff).map(([field, value]) => [field, value.before]),
  );
  for (const [field, value] of Object.entries(texts)) {
    diff[field] = { before: null, after: value };
  }
  const after = Object.fromEntries(
    Object.entries(diff).map(([field, value]) => [field, value.after]),
  );
  await audit.recordTenantMutation(
    {
      entityType: 'FinanceSettings',
      entityId: change.settingsId,
      action: AuditLogAction.UPDATE,
      before,
      after,
      changedFields: Object.keys(after).sort(),
      diff,
    },
    tx,
  );
}
