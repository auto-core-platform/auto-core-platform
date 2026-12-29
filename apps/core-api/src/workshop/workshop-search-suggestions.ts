import type { PrismaService } from '../prisma/prisma.service.js';
import { CustomerSearchProvider } from '../search/providers/customer-search.provider.js';
import { VehicleSearchProvider } from '../search/providers/vehicle-search.provider.js';
import { parseSearchQuery } from '../search/search-query.parser.js';
import type { SearchContext } from '../search/search.types.js';

/** At most this many "Did you mean" entries, vehicles and customers together. */
export const WORKSHOP_SUGGESTION_LIMIT = 5;

export interface SimilarHitIds {
  vehicleIds: string[];
  customerIds: string[];
}

/**
 * Similar customers and vehicles for an intake search without a hit. Reuses the fault-tolerant search of Strg+K
 * (AUT-1248), so the counter and the palette agree on what a typo finds.
 */
export async function findSimilarIntakeHits(
  prisma: PrismaService,
  {
    tenantId,
    siteId,
    role,
    query,
  }: { tenantId: string; siteId: string; role: string; query: string },
): Promise<SimilarHitIds> {
  const ctx: SearchContext = {
    tenantId,
    role,
    authUser: null,
    query: parseSearchQuery(query),
    limit: WORKSHOP_SUGGESTION_LIMIT,
    lang: 'de',
    getSiteScope: () =>
      Promise.resolve({ activeSiteId: siteId, siteIds: [siteId] }),
  };
  const [customers, vehicles] = await Promise.all([
    new CustomerSearchProvider(prisma).search(ctx),
    new VehicleSearchProvider(prisma).search(ctx),
  ]);
  const best = [...customers, ...vehicles]
    .sort((a, b) => b.score - a.score)
    .slice(0, WORKSHOP_SUGGESTION_LIMIT);
  const idsOf = (type: 'customer' | 'vehicle') =>
    best.filter((hit) => hit.type === type).map((hit) => hit.id);
  return { vehicleIds: idsOf('vehicle'), customerIds: idsOf('customer') };
}
