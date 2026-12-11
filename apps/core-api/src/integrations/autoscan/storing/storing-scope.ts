import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import { collectScopeIds } from '../articles/storage-scope.js';
import type { ScannerSiteTarget } from '../scanner-site-runner.service.js';

/**
 * The put-away lines a scanner request may see and write: the request's site, and, when the mapping names them,
 * the warehouse root and the receiving bin. Summary, container detail and every write use this one filter, so a
 * line that is not listed can never be opened or stored through a guessed id (AUT-2439).
 */
export async function putawayScope(
  prisma: Pick<PrismaService, 'storageLocation'>,
  target: ScannerSiteTarget,
): Promise<Prisma.PutawayLineWhereInput> {
  const { siteId, warehouseLocationId, receivingBinId } = target;
  if (!warehouseLocationId && !receivingBinId) {
    return { site_id: siteId };
  }
  const locations = await prisma.storageLocation.findMany({
    where: { site_id: siteId, deletedAt: null },
    select: { id: true, parent_id: true },
  });
  const scope = collectScopeIds(locations, warehouseLocationId);
  if (receivingBinId) {
    return {
      site_id: siteId,
      receiving_bin_id: scope.has(receivingBinId) ? receivingBinId : { in: [] },
    };
  }
  return { site_id: siteId, receiving_bin_id: { in: [...scope] } };
}
