import type { Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { VehicleDocumentStorage } from '../vehicle-document/vehicle-document.storage.js';

/** The database id of the signed-in user, for the audit trail. */
export async function findWarrantyAuditActorId(
  db: Pick<Prisma.TransactionClient, 'user'>,
  tenantContext: TenantContextService,
  tenantId: string,
): Promise<string | undefined> {
  const authUser = tenantContext.getAuthenticatedUser();
  if (!authUser?.userId) return undefined;
  const actor = await db.user.findFirst({
    where: { firebaseUid: authUser.userId, active_tenant_id: tenantId },
    select: { id: true },
  });
  return actor?.id;
}

type StoredClaimFile = { storage_bucket: string; storage_key: string };

/** Runs after the commit. A leftover object is only logged; it must not turn a finished change into an error. */
export async function removeStoredClaimFiles(
  storage: VehicleDocumentStorage,
  files: readonly StoredClaimFile[],
  logger: Logger,
): Promise<void> {
  for (const file of files) {
    await storage
      .remove({ bucket: file.storage_bucket, key: file.storage_key })
      .catch((error: unknown) => {
        logger.warn(`Could not remove ${file.storage_key}: ${String(error)}`);
      });
  }
}
