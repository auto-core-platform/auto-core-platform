import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

/** The signed-in user's row in this tenant, stored as author of approvals and signatures. */
export async function findActorUserId(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<string | null> {
  const firebaseUid = tenantContext.getAuthenticatedUser()?.userId;
  if (!firebaseUid) return null;
  const user = await prisma.user.findFirst({
    where: { firebaseUid, active_tenant_id: tenantId },
    select: { id: true },
  });
  return user?.id ?? null;
}
