import { NotFoundException } from '@nestjs/common';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** Sites the signed-in member may see; a caller who is no active member answers 404. */
export async function loadMemberSiteIds(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<string[]> {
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
    select: { site_id: true },
  });
  return memberships.map(({ site_id }) => site_id);
}
