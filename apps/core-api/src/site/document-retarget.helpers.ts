import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/**
 * Asserts that the authenticated user holds an active TenantMember and
 * an active SiteMembership on the specified target site.
 *
 * Ruling 14 / ADR-0022 §3:
 * Every document site change requires an active SiteMembership on the target site
 * (workshop, sales, purchase order, vehicle purchase, vehicle sale).
 * Names-only directory IDs are not authorization. Non-members fail with 422.
 */
export async function assertActiveTargetSiteMembership(
  prisma: PrismaService | Prisma.TransactionClient,
  tenantContext: TenantContextService,
  tenantId: string,
  targetSiteId: string,
): Promise<void> {
  const authUser = tenantContext.getAuthenticatedUser() as
    { userId?: string; role?: string } | undefined;

  if (!authUser?.userId) {
    throw new UnprocessableEntityException(
      'Active site membership required on target site',
    );
  }

  const user = await prisma.user.findUnique({
    where: { firebaseUid: authUser.userId },
    select: { id: true },
  });

  if (!user) {
    throw new UnprocessableEntityException(
      'Active site membership required on target site',
    );
  }

  const member = await prisma.tenantMember.findFirst({
    where: { tenant_id: tenantId, user_id: user.id, is_active: true },
    select: { id: true },
  });

  if (!member) {
    throw new UnprocessableEntityException(
      'Active site membership required on target site',
    );
  }

  const siteGrant = await prisma.siteMembership.findFirst({
    where: {
      tenant_id: tenantId,
      user_id: user.id,
      site_id: targetSiteId,
      is_active: true,
    },
    select: { id: true },
  });

  if (!siteGrant) {
    throw new UnprocessableEntityException(
      'Active site membership required on target site',
    );
  }
}

/**
 * Serializes site-level operations by locking participating site rows in
 * globally sorted site ID order and rechecking Site.is_active under that lock.
 *
 * Ruling 41 / ADR-0022 §3:
 * Two-site operations lock both sites in globally sorted site_id order
 * (then vehicle/transfer ids). Every caller-supplied target site must be
 * is_active or the write is 422.
 */
/**
 * Ruling 13: persisted document site_id must never be derived from the switcher.
 */
export function assertPersistedSiteId(
  siteId: string | null | undefined,
  message = 'Document site ownership is required',
): string {
  if (!siteId) {
    throw new UnprocessableEntityException(message);
  }
  return siteId;
}

export async function lockLegalEntityAndAssertActive(
  tx: Prisma.TransactionClient,
  tenantId: string,
  legalEntityId: string,
): Promise<void> {
  const lockResult = await tx.legalEntity.updateMany({
    where: {
      id: legalEntityId,
      tenant_id: tenantId,
      is_active: true,
    },
    data: { is_active: true },
  });
  if (lockResult.count > 0) return;

  const entity = await tx.legalEntity.findFirst({
    where: { id: legalEntityId, tenant_id: tenantId },
    select: { id: true },
  });
  if (entity) {
    throw new UnprocessableEntityException({
      code: 'LEGAL_ENTITY_INACTIVE',
      message: 'The legal entity is inactive.',
    });
  }
  throw new NotFoundException('Legal entity not found');
}

/**
 * `FOR NO KEY UPDATE` still queues behind every other site lock and the deactivation of the site, but lets foreign key
 * checks through. Two kinds of holder need that:
 * - One that goes on to lock stock: a booking holding the stock re-checks its site key (AUT-3363).
 * - One that goes on to take a document number or the period lock: both lock `finance_settings`, and whoever holds that
 *   row then inserts a document whose site key is checked.
 *
 * `FOR UPDATE` stays the default: it also waits for uncommitted rows of the site that were written without a site lock.
 */
export type SiteLockStrength = 'FOR UPDATE' | 'FOR NO KEY UPDATE';

const SITE_LOCK_STRENGTHS: ReadonlySet<string> = new Set([
  'FOR UPDATE',
  'FOR NO KEY UPDATE',
]);

/** Locks the site rows until the transaction ends, in one global order. */
export async function lockSites(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteIds: string[],
  strength: SiteLockStrength = 'FOR UPDATE',
): Promise<Array<{ id: string; is_active: boolean }>> {
  if (!SITE_LOCK_STRENGTHS.has(strength)) {
    throw new RangeError(`Disallowed site lock strength: ${String(strength)}`);
  }
  const sorted = Array.from(new Set(siteIds.filter(Boolean))).sort();
  if (sorted.length === 0) {
    return [];
  }

  // eslint-disable-next-line no-restricted-syntax -- Ruling 41 site lock order
  const lockedSites = await tx.$queryRaw<
    Array<{ id: string; is_active: boolean }>
  >`
    SELECT id, is_active
    FROM sites
    WHERE tenant_id = ${tenantId}
      AND id IN (${Prisma.join(sorted)})
    ORDER BY id
    ${Prisma.raw(strength)}
  `;

  if (lockedSites.length !== sorted.length) {
    throw new UnprocessableEntityException(
      'Target site not found in this tenant',
    );
  }
  return lockedSites;
}

export async function lockSitesAndAssertActive(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteIds: string[],
  strength?: SiteLockStrength,
): Promise<void> {
  const lockedSites = await lockSites(tx, tenantId, siteIds, strength);
  const inactive = lockedSites.find((s) => !s.is_active);
  if (inactive) {
    throw new UnprocessableEntityException('Target site is inactive');
  }
}

/**
 * The site step of the ADR-0023 lock order: legal entity, site, finance settings, source, invoice. Everything that
 * issues, credits or settles takes it before `lockFinanceSettings`.
 *
 * `FOR NO KEY UPDATE`: number allocation holds the finance settings while its insert checks the site key. With
 * `FOR UPDATE` that check would wait for a holder that itself waits for the finance settings.
 */
export async function lockSitesBeforeFinanceSettings(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteIds: string[],
): Promise<void> {
  await lockSitesAndAssertActive(tx, tenantId, siteIds, 'FOR NO KEY UPDATE');
}
