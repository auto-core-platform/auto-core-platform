import { AuditActorType, AuditLogAction, type Prisma } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

type PartLineAuditParams = {
  tenantId: string;
  lineId: string;
  label: string;
  source: string;
  before: Prisma.InputJsonValue;
  after: Prisma.InputJsonValue;
};

/**
 * Audit row of a part-line state change (issue, cancel), written inside the caller's transaction so the
 * change and its audit commit together. The actor comes from the request context.
 */
export async function writePartLineAudit(
  tx: Prisma.TransactionClient,
  params: PartLineAuditParams,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: params.tenantId,
      entity_type: 'WorkshopTaskLineItem',
      entity_id: params.lineId,
      entity_label: params.label,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_email: user?.email ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: params.source,
      before: params.before,
      after: params.after,
    },
  });
}
