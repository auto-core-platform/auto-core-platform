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
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: params.source,
      before: params.before,
      after: params.after,
    },
  });
}

/**
 * Entry in the change history of the order, which lists only rows of the order itself (AUT-4402). Ids and numbers
 * only: line texts stay out of the log.
 */
export async function writePartReturnOrderAudit(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    orderId: string;
    lineId: string;
    quantityBefore: number;
    quantityAfter: number;
    returned: number;
    stillNeeded: boolean;
  },
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: params.tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: params.orderId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: 'workshop-part-return-staged',
      before: { part_quantity: params.quantityBefore },
      after: {
        part_quantity: params.quantityAfter,
        part_returned: params.returned,
        part_still_needed: params.stillNeeded,
        line_item_id: params.lineId,
      },
      changed_fields: ['part_quantity', 'part_returned', 'part_still_needed'],
    },
  });
}
