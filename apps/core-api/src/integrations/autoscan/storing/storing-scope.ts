import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { collectScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';

type ScopeLocation = { id: string; parent_id: string | null };

/**
 * The put-away lines a scanner request may see and write: the request's site, and, when the mapping names them,
 * the warehouse root and the receiving bin. Summary, container detail and every write use this one filter, so a
 * line that is not listed can never be opened or stored through a guessed id (AUT-2439). Built from the site's
 * locations, which a batch loads once.
 */
export function putawayScopeOf(
  target: ScannerSiteTarget,
  locations: readonly ScopeLocation[],
): Prisma.PutawayLineWhereInput {
  const { siteId, warehouseLocationId, receivingBinId } = target;
  if (!warehouseLocationId && !receivingBinId) {
    return { site_id: siteId };
  }
  const scope = collectScopeIds(locations, warehouseLocationId);
  if (receivingBinId) {
    return {
      site_id: siteId,
      receiving_bin_id: scope.has(receivingBinId) ? receivingBinId : { in: [] },
    };
  }
  return { site_id: siteId, receiving_bin_id: { in: [...scope] } };
}

/** `putawayScopeOf` for a single read: loads the site's locations only when the mapping needs them. */
export async function putawayScope(
  prisma: Pick<PrismaService, 'storageLocation'>,
  target: ScannerSiteTarget,
): Promise<Prisma.PutawayLineWhereInput> {
  if (!target.warehouseLocationId && !target.receivingBinId) {
    return { site_id: target.siteId };
  }
  return putawayScopeOf(
    target,
    await prisma.storageLocation.findMany({
      where: { site_id: target.siteId, deletedAt: null },
      select: { id: true, parent_id: true },
    }),
  );
}
