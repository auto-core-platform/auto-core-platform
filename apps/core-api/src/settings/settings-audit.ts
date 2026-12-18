import { ForbiddenException } from '@nestjs/common';
import type { AuditLogAction } from '@prisma/client';
import type { AuditService } from '../audit/audit.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';

/** The signed-in member as a user row of the active tenant; anyone else is refused with `deniedMessage`. */
export async function resolveSettingsActorUserId(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  deniedMessage: string,
): Promise<string> {
  const user = tenantContext.getAuthenticatedUser();
  const actor = user
    ? await prisma.user.findFirst({
        where: { firebaseUid: user.userId, active_tenant_id: tenantId },
        select: { id: true },
      })
    : null;
  if (!actor) {
    throw new ForbiddenException(deniedMessage);
  }
  return actor.id;
}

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
