import { ConflictException, ForbiddenException } from '@nestjs/common';
import type { SystemPrismaClient } from '../prisma/system-prisma.types.js';

export const SITE_MEMBERSHIP_ERROR_CODES = {
  OWNER_ONLY: 'SITE_MEMBERSHIP_OWNER_ONLY',
  OWN_LAST_SITE: 'SITE_MEMBERSHIP_OWN_LAST_SITE',
} as const;

export interface SiteRemovalRequest {
  tenantId: string;
  /** Database id of the member who loses the sites. */
  userId: string;
  /** `userId` is the Firebase UID, as in `AuthenticatedUser`. */
  caller: { userId: string; role: string };
  removedSiteIds: readonly string[];
}

type SiteRemovalDb = Pick<
  SystemPrismaClient,
  'siteMembership' | 'tenantMember'
>;

/** True when the removal takes away every site the member can currently work at. */
async function removesLastUsableSite(
  db: SiteRemovalDb,
  request: SiteRemovalRequest,
): Promise<boolean> {
  const usable = await db.siteMembership.findMany({
    where: {
      tenant_id: request.tenantId,
      user_id: request.userId,
      is_active: true,
      site: { is_active: true },
    },
    select: { site_id: true },
  });
  return (
    usable.length > 0 &&
    usable.every((row) => request.removedSiteIds.includes(row.site_id))
  );
}

/**
 * AUT-3393: only an owner takes sites from an owner, and nobody removes their own last site. Call inside the
 * removing transaction, after the authorization lock and before the delete.
 */
export async function assertSiteRemovalAllowed(
  db: SiteRemovalDb,
  request: SiteRemovalRequest,
): Promise<void> {
  if (request.removedSiteIds.length === 0) return;
  const target = await db.tenantMember.findFirst({
    where: { tenant_id: request.tenantId, user_id: request.userId },
    select: { role: true, user: { select: { firebaseUid: true } } },
  });
  if (!target) return;

  if (target.role === 'OWNER' && request.caller.role !== 'OWNER') {
    throw new ForbiddenException({
      code: SITE_MEMBERSHIP_ERROR_CODES.OWNER_ONLY,
      message: 'Only an owner can remove sites from an owner.',
    });
  }
  if (
    target.user.firebaseUid === request.caller.userId &&
    (await removesLastUsableSite(db, request))
  ) {
    throw new ConflictException({
      code: SITE_MEMBERSHIP_ERROR_CODES.OWN_LAST_SITE,
      message: 'You cannot remove your own last site.',
    });
  }
}
