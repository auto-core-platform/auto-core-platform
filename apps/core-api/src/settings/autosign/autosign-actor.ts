import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../../common/services/tenant-context.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

/** The authenticated user as a user row of the active tenant, or 403 with `deniedMessage`. */
export async function resolveAutosignActorUserId(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  tenantId: string,
  deniedMessage: string,
): Promise<string> {
  const user = tenantContext.getAuthenticatedUser();
  const actor = user
    ? await prisma.user.findFirst({
        where: { firebaseUid: user.userId, active_tenant_id: tenantId },
        select: { id: true },
      })
    : null;
  if (!actor) throw new ForbiddenException(deniedMessage);
  return actor.id;
}
