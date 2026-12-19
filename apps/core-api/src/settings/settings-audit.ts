import type { AuditLogAction } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';

/** One audit entry of a settings write, inside the write's transaction. */
export function recordSettingsAudit(
  audit: AuditService,
  tx: Parameters<AuditService['recordTenantMutation']>[1],
  source: { entityType: string; source: string },
  entry: {
    entityId: string;
    actorUserId: string;
    action: AuditLogAction;
    before?: object;
    after?: object;
  },
) {
  return audit.recordTenantMutation({ ...source, ...entry }, tx);
}
