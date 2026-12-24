import { BadRequestException } from '@nestjs/common';
import type { SystemPrismaClient } from '../prisma/system-prisma.types.js';

type SiteAssignmentDb = Pick<
  SystemPrismaClient,
  'site' | 'siteMembership' | 'user'
>;

export interface SiteAssignmentResult {
  /** Sites the user lost access to (their active site is cleared when it is one of them). */
  removedSiteIds: string[];
  changed: boolean;
}

function uniqueIds(siteIds: readonly string[]): string[] {
  return [...new Set(siteIds)];
}

async function assertSitesInTenant(
  db: SiteAssignmentDb,
  tenantId: string,
  siteIds: string[],
): Promise<void> {
  if (siteIds.length === 0) return;
  const found = await db.site.count({
    where: { tenant_id: tenantId, id: { in: siteIds }, is_active: true },
  });
  if (found !== siteIds.length) {
    throw new BadRequestException(
      'Every site must be an active site of this tenant.',
    );
  }
}

async function applySiteChanges(
  db: SiteAssignmentDb,
  scope: { tenantId: string; userId: string },
  changes: { create: string[]; reactivate: string[]; remove: string[] },
): Promise<void> {
  const { tenantId, userId } = scope;
  if (changes.create.length > 0) {
    await db.siteMembership.createMany({
      data: changes.create.map((siteId) => ({
        tenant_id: tenantId,
        user_id: userId,
        site_id: siteId,
        is_active: true,
      })),
    });
  }
  if (changes.reactivate.length > 0) {
    await db.siteMembership.updateMany({
      where: {
        tenant_id: tenantId,
        user_id: userId,
        site_id: { in: changes.reactivate },
      },
      data: { is_active: true },
    });
  }
  if (changes.remove.length > 0) {
    await db.siteMembership.deleteMany({
      where: {
        tenant_id: tenantId,
        user_id: userId,
        site_id: { in: changes.remove },
      },
    });
    // Ruling 10: removing the membership of the active site clears it.
    await db.user.updateMany({
      where: {
        id: userId,
        active_tenant_id: tenantId,
        active_site_id: { in: changes.remove },
      },
      data: { active_site_id: null },
    });
  }
}

interface SiteScope {
  tenantId: string;
  userId: string;
}

/**
 * Creates the missing memberships for `wanted` and reactivates inactive ones. Only sites that are added or
 * reactivated must be active sites of the tenant; existing memberships (e.g. at archived sites) stay as they are.
 */
async function addSites(
  db: SiteAssignmentDb,
  scope: SiteScope,
  wanted: string[],
): Promise<{ created: number; reactivated: number }> {
  const existing = await db.siteMembership.findMany({
    where: { tenant_id: scope.tenantId, user_id: scope.userId },
    select: { site_id: true, is_active: true },
  });
  const existingBySite = new Map(existing.map((row) => [row.site_id, row]));
  const create = wanted.filter((siteId) => !existingBySite.has(siteId));
  const reactivate = wanted.filter(
    (siteId) => existingBySite.get(siteId)?.is_active === false,
  );
  await assertSitesInTenant(db, scope.tenantId, [...create, ...reactivate]);
  await applySiteChanges(db, scope, { create, reactivate, remove: [] });
  return { created: create.length, reactivated: reactivate.length };
}

/**
 * Makes `siteIds` the user's complete set of site memberships in the tenant: missing ones are created
 * (inactive ones reactivated), the others are removed. All writes use the caller's transaction, so a
 * throwing `beforeRemove` rolls them back.
 */
export async function replaceMemberSites(
  db: SiteAssignmentDb,
  input: {
    tenantId: string;
    userId: string;
    siteIds: readonly string[];
    beforeRemove: (removedSiteIds: string[]) => Promise<void>;
  },
): Promise<SiteAssignmentResult> {
  const scope = { tenantId: input.tenantId, userId: input.userId };
  const wanted = uniqueIds(input.siteIds);
  const added = await addSites(db, scope, wanted);

  const current = await db.siteMembership.findMany({
    where: { tenant_id: scope.tenantId, user_id: scope.userId },
    select: { site_id: true },
  });
  const remove = current
    .map((row) => row.site_id)
    .filter((siteId) => !wanted.includes(siteId));
  await input.beforeRemove(remove);
  await applySiteChanges(db, scope, { create: [], reactivate: [], remove });

  return {
    removedSiteIds: remove,
    changed: added.created + added.reactivated + remove.length > 0,
  };
}

/**
 * Invitation: adds `siteIds` to the member's sites (other memberships are left alone) and, when the user has
 * no active site in this tenant yet, makes the first one active so the first sign-in lands there.
 */
export async function assignInviteSites(
  db: SiteAssignmentDb,
  input: { tenantId: string; userId: string; siteIds: readonly string[] },
): Promise<void> {
  const wanted = uniqueIds(input.siteIds);
  if (wanted.length === 0) return;
  await addSites(
    db,
    { tenantId: input.tenantId, userId: input.userId },
    wanted,
  );
  await db.user.updateMany({
    where: {
      id: input.userId,
      active_tenant_id: input.tenantId,
      active_site_id: null,
    },
    data: { active_site_id: wanted[0] },
  });
}
