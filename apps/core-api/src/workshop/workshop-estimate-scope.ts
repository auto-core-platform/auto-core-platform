import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { SiteContextService } from '../common/services/site-context.service.js';
import { assertSiteReadAccess } from '../site/site.authorization.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

/**
 * Kostenvoranschlag actions and advisor decisions are for back-office roles (ADR-0025 §5). TECH sessions are
 * refused, and so is every role not on this list.
 */
export const ESTIMATE_ROLES: ReadonlySet<string> = new Set([
  'OWNER',
  'ADMIN',
  'SALES',
]);

/** Accounting bills the order, so it reads estimates; it changes, sends and decides none (AUT-3896). */
const ESTIMATE_READ_ROLES: ReadonlySet<string> = new Set([
  ...ESTIMATE_ROLES,
  'ACCOUNTING',
]);

export type EstimateScope = { tenantId: string; siteId: string };

/** Where clause of one estimate version inside the caller's tenant and site. */
export function scopedVersionWhere(versionId: string, scope: EstimateScope) {
  return {
    id: versionId,
    tenant_id: scope.tenantId,
    estimate: { site_id: scope.siteId },
  };
}

export function assertEstimateRole(
  tenantContext: TenantContextService,
  roles: ReadonlySet<string> = ESTIMATE_ROLES,
): void {
  const user = tenantContext.getAuthenticatedUser();
  if (
    (!user?.role || !roles.has(user.role)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException({
      code: 'ESTIMATE_ROLE_FORBIDDEN',
      message:
        'Kostenvoranschlag actions require the owner, admin or sales role.',
    });
  }
}

/**
 * AUT-4919: a custom role that only reads orders does not open what the estimate roles alone see; it needs the
 * right to read estimates or to edit orders.
 */
export function assertCustomRoleMayHandleOrderDocuments(
  tenantContext: TenantContextService,
): void {
  const role = tenantContext.getAuthenticatedUser()?.role;
  const custom = TenantContextStorage.getCustomRolePermissions();
  if (
    !ESTIMATE_ROLES.has(role ?? '') &&
    !custom.has('workshop.estimate.read') &&
    !custom.has('workshop.order.update')
  ) {
    throw new ForbiddenException({
      code: 'ESTIMATE_ROLE_FORBIDDEN',
      message:
        'Kostenvoranschlag actions require the owner, admin or sales role.',
    });
  }
}

type ScopeDeps = {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  siteContext: SiteContextService;
};

/** Role, tenant and active site of the request, with the site read check every estimate action runs. */
export async function resolveEstimateScope(
  deps: ScopeDeps,
  roles: ReadonlySet<string> = ESTIMATE_ROLES,
): Promise<EstimateScope> {
  assertEstimateRole(deps.tenantContext, roles);
  const tenantId = await deps.tenantContext.getTenantId();
  const siteId = await deps.siteContext.getSiteId();
  await assertSiteReadAccess(deps.prisma, deps.tenantContext, tenantId, siteId);
  return { tenantId, siteId };
}

/** The scope of a read of estimates, which accounting may do as well. */
export function resolveEstimateReadScope(
  deps: ScopeDeps,
): Promise<EstimateScope> {
  return resolveEstimateScope(deps, ESTIMATE_READ_ROLES);
}

/** Same role set for a workshop action that is not an estimate action, such as resuming waiting tasks. */
export function assertBackOfficeRole(
  tenantContext: TenantContextService,
  action: string,
): void {
  const user = tenantContext.getAuthenticatedUser();
  if (
    (!user?.role || !ESTIMATE_ROLES.has(user.role)) &&
    !TenantContextStorage.isGrantedByCustomRole()
  ) {
    throw new ForbiddenException({
      code: 'WORKSHOP_ROLE_FORBIDDEN',
      message: `${action} requires the owner, admin or sales role.`,
    });
  }
}

/**
 * The internal user id of the signed-in advisor, for evidence rows that reference users. The session carries the
 * Firebase uid, so the user is looked up in the active tenant (the same rule as the API key actor).
 */
export async function resolveActorUserId(deps: {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  tenantId: string;
}): Promise<string> {
  const firebaseUid = deps.tenantContext.getAuthenticatedUser()?.userId;
  const actor = firebaseUid
    ? await deps.prisma.user.findFirst({
        where: { firebaseUid, active_tenant_id: deps.tenantId },
        select: { id: true },
      })
    : null;
  if (!actor) {
    throw new ForbiddenException({
      code: 'ESTIMATE_ROLE_FORBIDDEN',
      message: 'Only a signed-in owner, admin or sales user can record this.',
    });
  }
  return actor.id;
}

/** Like {@link resolveActorUserId}, but null when the session has no matching user (agent sends, seeds). */
export async function findActorUserId(deps: {
  prisma: PrismaService;
  tenantContext: TenantContextService;
  tenantId: string;
}): Promise<string | null> {
  const firebaseUid = deps.tenantContext.getAuthenticatedUser()?.userId;
  if (!firebaseUid) return null;
  const actor = await deps.prisma.user.findFirst({
    where: { firebaseUid, active_tenant_id: deps.tenantId },
    select: { id: true },
  });
  return actor?.id ?? null;
}
