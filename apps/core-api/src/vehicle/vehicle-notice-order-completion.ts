import { AuditLogAction, Prisma, VehicleNoticeStatus } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { writeNoticeAudit } from './vehicle-notice-audit.js';

/**
 * Closes the campaign and recall notices whose campaign task sits on a workshop order that has
 * just reached COMPLETED. Runs in the order-completion transaction; every notice gets an audit row.
 */
export async function completeNoticesForOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  orderId: string,
): Promise<number> {
  const open = await tx.vehicleNotice.findMany({
    where: {
      tenant_id: tenantId,
      status: VehicleNoticeStatus.OPEN,
      resolved_workshop_order_id: orderId,
    },
  });
  const actorUserId = TenantContextStorage.getUser()?.userId ?? null;
  let closed = 0;
  for (const before of open) {
    const { count } = await tx.vehicleNotice.updateMany({
      where: {
        id: before.id,
        tenant_id: tenantId,
        status: VehicleNoticeStatus.OPEN,
      },
      data: {
        status: VehicleNoticeStatus.DONE,
        resolved_at: new Date(),
        resolved_by_user_id: actorUserId,
      },
    });
    if (count === 0) {
      continue;
    }
    closed += 1;
    await writeNoticeAudit(tx, {
      tenantId,
      noticeId: before.id,
      action: AuditLogAction.UPDATE,
      before,
      after: {
        ...before,
        status: VehicleNoticeStatus.DONE,
        resolved_at: new Date(),
      },
    });
  }
  return closed;
}
