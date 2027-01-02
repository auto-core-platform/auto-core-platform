import { ForbiddenException } from '@nestjs/common';
import { AuditActorType, AuditLogAction, type Prisma } from '@prisma/client';
import { isApiKeyPrincipal } from '../auth/types/authenticated-user.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

export type CustomerRestrictedFilter = 'true' | 'false' | 'all';

const LIFT_LEGACY_RESTRICTION_ROLES = new Set(['OWNER', 'ADMIN', 'SALES']);

export function assertCanLiftLegacyRestriction(
  tenantContext: TenantContextService,
): string | null {
  const user = tenantContext.getAuthenticatedUser();
  if (isApiKeyPrincipal(user)) {
    throw new ForbiddenException(
      'Lifting legacy restriction is not allowed for API keys.',
    );
  }
  if (
    !LIFT_LEGACY_RESTRICTION_ROLES.has(user?.role ?? '') &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException(
      'Lifting legacy restriction is not allowed for this role.',
    );
  }
  return user?.userId ?? null;
}

export function buildRestrictedWhere(
  restricted?: CustomerRestrictedFilter,
): Prisma.CustomerWhereInput {
  if (restricted === 'true') {
    return { legacy_restricted_at: { not: null } };
  }
  if (restricted === 'all') {
    return {};
  }
  return { legacy_restricted_at: null };
}

export async function liftCustomerLegacyRestrictionIfPresent(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    customerId: string;
    actorId?: string | null;
    source: string;
    reason: string;
  },
): Promise<boolean> {
  const existing = await tx.customer.findFirst({
    where: { id: params.customerId, tenant_id: params.tenantId },
    select: {
      id: true,
      legacy_restricted_at: true,
      legacy_restricted_reason: true,
    },
  });
  if (!existing?.legacy_restricted_at) {
    return false;
  }

  const updated = await tx.customer.updateMany({
    where: {
      id: params.customerId,
      tenant_id: params.tenantId,
      legacy_restricted_at: { not: null },
    },
    data: {
      legacy_restricted_at: null,
      legacy_restricted_reason: null,
    },
  });
  if (updated.count === 0) {
    return false;
  }

  await tx.auditLog.create({
    data: {
      tenant_id: params.tenantId,
      entity_type: 'Customer',
      entity_id: params.customerId,
      action: AuditLogAction.UPDATE,
      actor_type: params.actorId ? AuditActorType.USER : AuditActorType.SYSTEM,
      actor_id: params.actorId ?? null,
      source: params.source,
      before: {
        legacy_restricted_at: existing.legacy_restricted_at.toISOString(),
        legacy_restricted_reason: existing.legacy_restricted_reason,
      },
      after: {
        legacy_restricted_at: null,
        legacy_restricted_reason: null,
        lift_reason: params.reason,
      },
    },
  });
  return true;
}
