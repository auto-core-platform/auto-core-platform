import {
  AuditActorType,
  AuditLogAction,
  Prisma,
  type VehicleParty,
} from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/** The audit snapshot of an owner row: IDs and dates only, never a customer name (names are resolved on read). */
function partyAuditSnapshot(party: VehicleParty, customerId: string | null) {
  return {
    vehicle_id: party.vehicle_id,
    role: party.role,
    customer_id: customerId,
    valid_from: party.valid_from?.toISOString().slice(0, 10) ?? null,
    valid_to: party.valid_to?.toISOString().slice(0, 10) ?? null,
    source: party.source,
  };
}

/**
 * Writes the audit row of a same-day owner correction (the row is re-pointed at another customer or
 * withdrawn) inside the caller's transaction, so the change and its audit commit together. The actor
 * comes from the request context.
 */
export async function writeSameDayOwnerAudit(
  tx: Prisma.TransactionClient,
  tenantId: string,
  owner: VehicleParty,
  nextCustomerId: string | null,
): Promise<void> {
  const user = TenantContextStorage.getUser();
  const meta = TenantContextStorage.getRequestMeta();
  const withdrawn = nextCustomerId === null;
  await tx.auditLog.create({
    data: {
      tenant_id: tenantId,
      entity_type: 'VehicleParty',
      entity_id: owner.id,
      action: withdrawn ? AuditLogAction.DELETE : AuditLogAction.UPDATE,
      actor_user_id: user?.userId ?? null,
      actor_role: user?.role ?? null,
      actor_type: user ? AuditActorType.USER : AuditActorType.SYSTEM,
      request_id: meta?.auditCorrelationId ?? meta?.requestId ?? null,
      source: meta?.source ?? null,
      before: partyAuditSnapshot(owner, owner.customer_id),
      after: withdrawn
        ? Prisma.JsonNull
        : partyAuditSnapshot(owner, nextCustomerId),
      changed_fields: withdrawn ? Prisma.JsonNull : ['customer_id'],
    },
  });
}
