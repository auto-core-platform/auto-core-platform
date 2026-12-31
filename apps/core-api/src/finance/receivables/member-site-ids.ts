import { NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export type MemberSiteScope = {
  siteIds: string[];
  legalEntityIds: string[];
};

/** Sites and legal entities the signed-in member may see; a caller who is no active member answers 404. */
export async function loadMemberSiteScope(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<MemberSiteScope> {
  const firebaseUid = tenantContext.getAuthenticatedUser()?.userId ?? '';
  const member = await prisma.tenantMember.findFirst({
    where: { tenant_id: tenantId, is_active: true, user: { firebaseUid } },
    select: { user_id: true },
  });
  if (!member) throw new NotFoundException();
  const memberships = await prisma.siteMembership.findMany({
    where: {
      tenant_id: tenantId,
      user_id: member.user_id,
      is_active: true,
      tenantMember: { tenant_id: tenantId, is_active: true },
      site: { tenant_id: tenantId, is_active: true },
    },
    select: {
      site_id: true,
      site: { select: { legal_entity_id: true } },
    },
  });
  const siteIds = [...new Set(memberships.map(({ site_id }) => site_id))];
  const legalEntityIds = [
    ...new Set(
      memberships
        .map(({ site }) => site?.legal_entity_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ];
  return { siteIds, legalEntityIds };
}

/** Sites the signed-in member may see; a caller who is no active member answers 404. */
export async function loadMemberSiteIds(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<string[]> {
  const { siteIds } = await loadMemberSiteScope(
    prisma,
    tenantContext,
    tenantId,
  );
  return siteIds;
}
