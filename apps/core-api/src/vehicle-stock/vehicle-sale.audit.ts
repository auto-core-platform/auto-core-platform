import type { Prisma, VehicleSaleLine } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { buildAuditLogCreateData } from '../prisma/prisma-audit.extension.js';

/** The local user behind the authenticated Firebase session, within the tenant, for audit rows. */
export async function findAuditActorId(
  tx: Prisma.TransactionClient,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<string | undefined> {
  const authUser = tenantContext.getAuthenticatedUser();
  const actor = authUser?.userId
    ? await tx.user.findFirst({
        where: {
          firebaseUid: authUser.userId,
          active_tenant_id: tenantId,
        },
        select: { id: true },
      })
    : null;
  return actor?.id;
}

/**
 * AUT-4550: the confirmation of money paid for the customer belongs in the audit log. The Prisma extension
 * records changes of a position but no creates, so adding one writes its history row here.
 */
export async function recordPassThroughLineAdded(
  tx: Pick<Prisma.TransactionClient, 'auditLog'>,
  line: VehicleSaleLine,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  if (line.tax_rule !== 'PASS_THROUGH' || !user?.tenantId) return;
  const data = buildAuditLogCreateData({
    actor: {
      tenantId: user.tenantId,
      user,
      requestMeta: TenantContextStorage.getRequestMeta(),
    },
    model: 'VehicleSaleLine',
    entityId: line.id,
    action: 'CREATE',
    before: null,
    after: line,
  });
  if (!data) return;
  await tx.auditLog.create({
    data: data as Prisma.AuditLogUncheckedCreateInput,
  });
}
