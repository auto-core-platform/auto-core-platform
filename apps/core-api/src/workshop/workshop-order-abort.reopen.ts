import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  type WorkshopOrder,
} from '@prisma/client';
import { ConflictException } from '@nestjs/common';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

type StoppedMarker = Pick<
  WorkshopOrder,
  'aborted_at' | 'abort_reason' | 'abort_charge'
>;

/**
 * A stopped order's filled box is only known by its stopped marker (AUT-3202), so the order cannot take work
 * again until the parts desk confirmed that the box went back to stock.
 */
export function assertNoBoxAwaitsReturn(
  order: Pick<WorkshopOrder, 'aborted_at' | 'staging_location_id'>,
): void {
  if (order.aborted_at && order.staging_location_id) {
    throw new ConflictException({
      code: 'WORKSHOP_ORDER_BOX_WAITING',
      message:
        'Confirm in parts picking that the box was put back, then add the work.',
    });
  }
}

/** Removes "work stopped" from a reopened order; the audit log keeps who stopped it, why and how (AUT-3202). */
export async function clearStoppedMarker(
  tx: Prisma.TransactionClient,
  order: { tenantId: string; siteId: string; orderId: string },
  before: StoppedMarker,
): Promise<void> {
  const { tenantId, siteId, orderId } = order;
  const cleared = {
    aborted_at: null,
    abort_reason: null,
    abort_charge: null,
  };
  await tx.workshopOrder.updateMany({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    data: cleared,
  });
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: tenantId,
      entity_type: 'WorkshopOrder',
      entity_id: orderId,
      action: AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: meta?.source ?? null,
      before: {
        aborted_at: before.aborted_at?.toISOString() ?? null,
        abort_reason: before.abort_reason,
        abort_charge: before.abort_charge,
      },
      after: cleared,
    },
  });
}
