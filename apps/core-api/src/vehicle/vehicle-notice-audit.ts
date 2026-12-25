import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  type VehicleNotice,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { dateToDay } from './vehicle-party-date.util.js';

/** The audit snapshot of a notice: only fields a user can see or change. */
export function noticeAuditSnapshot(row: VehicleNotice) {
  return {
    vehicle_id: row.vehicle_id,
    type: row.type,
    title: row.title,
    body: row.body,
    status: row.status,
    external_ref: row.external_ref,
    due_date: dateToDay(row.due_date),
    resolved_at: row.resolved_at?.toISOString() ?? null,
    resolved_workshop_order_id: row.resolved_workshop_order_id,
    resolution_reason: row.resolution_reason,
    resolution_note: row.resolution_note,
  };
}

type NoticeAuditParams = {
  tenantId: string;
  noticeId: string;
  action: AuditLogAction;
  before?: VehicleNotice | null;
  after: VehicleNotice;
};

/**
 * Writes the audit row of a notice change inside the caller's transaction, so the change and its
 * audit commit together. The actor comes from the request context.
 */
export async function writeNoticeAudit(
  tx: Prisma.TransactionClient,
  params: NoticeAuditParams,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  await tx.auditLog.create({
    data: {
      tenant_id: params.tenantId,
      entity_type: 'VehicleNotice',
      entity_id: params.noticeId,
      action: params.action,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: meta?.source ?? null,
      before: params.before
        ? noticeAuditSnapshot(params.before)
        : Prisma.JsonNull,
      after: noticeAuditSnapshot(params.after),
    },
  });
}
