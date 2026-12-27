import { AuditActorType, AuditLogAction, Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { CallerAccess } from './stock-transfer-access.types.js';

/** What the audit log cannot tell from the header row: line changes and shipments of less than approved. */
export type StockTransferEventKind =
  'CHANGED' | 'REMAINDER_LATER' | 'REMAINDER_DROPPED' | 'FOLLOW_UP_OF';

export type StockTransferChangedField = 'note' | 'neededBy' | 'workshopOrder';

export interface StockTransferEventPayload {
  kind: StockTransferEventKind;
  lines: Array<{
    sku: string | null;
    name: string | null;
    quantity: string;
    previousQuantity?: string;
  }>;
  changedFields?: StockTransferChangedField[];
  relatedTransfer?: { id: string; number: string };
}

/** Writes one history entry of a transfer into the audit log, in the transaction of the change. */
export async function recordTransferEvent(
  tx: Prisma.TransactionClient,
  tenantContext: TenantContextService,
  access: CallerAccess,
  transferId: string,
  event: StockTransferEventPayload,
): Promise<void> {
  const user = tenantContext.getAuthenticatedUser();
  await tx.auditLog.create({
    data: {
      tenant_id: access.tenantId,
      entity_type: 'StockTransfer',
      entity_id: transferId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: AuditActorType.USER,
      source: 'API',
      after: { transferEvent: event } as unknown as Prisma.InputJsonValue,
      changed_fields: ['transferEvent'],
    },
  });
}
