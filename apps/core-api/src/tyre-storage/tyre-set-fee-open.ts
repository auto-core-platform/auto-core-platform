import type { PrismaService } from '../prisma/prisma.service.js';
import type { TyreSetResponseDto } from './dto/tyre-set.dto.js';
import { isStorageFeeOpen } from './tyre-storage-fee.helpers.js';

/**
 * Adds `storageFeeOpen` to the sets. Roles that may not see the fee get the sets unchanged, as do
 * rows without the billed season.
 */
export async function withStorageFeeOpen<T extends TyreSetResponseDto>(
  prisma: Pick<PrismaService, 'tyreStorageSettings'>,
  scope: { tenantId: string; now: Date; canSeeFee: boolean },
  sets: T[],
): Promise<T[]> {
  const { tenantId, now, canSeeFee } = scope;
  if (!canSeeFee || sets.every((set) => set.storageFeePeriod === undefined)) {
    return sets;
  }
  const settings = await prisma.tyreStorageSettings.findFirst({
    where: { tenant_id: tenantId },
  });
  return sets.map((set) =>
    set.storageFeePeriod === undefined
      ? set
      : {
          ...set,
          storageFeeOpen:
            settings !== null &&
            isStorageFeeOpen(
              settings,
              {
                status: set.status,
                storedSince: set.storedSince ? new Date(set.storedSince) : null,
                billedPeriod: set.storageFeePeriod,
              },
              now,
            ),
        },
  );
}
