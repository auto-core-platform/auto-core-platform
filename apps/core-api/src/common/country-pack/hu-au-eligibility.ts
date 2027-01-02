import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'legalEntity' | 'site'>;

export type HuAuEligibility = {
  /** False without a German legal entity: then no vehicle may get a HU/AU date. */
  available: boolean;
  /** Sites of other countries; their vehicles may not get one either. */
  blockedSiteIds: string[];
  /** Whether a vehicle at this site may get a HU/AU date. */
  allows: (siteId: string | null) => boolean;
};

/**
 * AUT-4309: which vehicles may get a German HU/AU date. The tenant needs a German legal entity and
 * the vehicle must not stand at a site of another country. A vehicle without a site counts: once it
 * carries the date, it follows the HU/AU (see `hu_au_applies`).
 */
export async function loadHuAuEligibility(
  db: Db,
  tenantId: string,
): Promise<HuAuEligibility> {
  const entities = await db.legalEntity.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, country_iso: true },
  });
  const available = entities.some((entity) => entity.country_iso === 'DE');
  const otherEntityIds = entities
    .filter((entity) => entity.country_iso !== 'DE')
    .map((entity) => entity.id);
  const otherSites =
    !available || otherEntityIds.length === 0
      ? []
      : await db.site.findMany({
          where: {
            tenant_id: tenantId,
            legal_entity_id: { in: otherEntityIds },
          },
          select: { id: true },
        });
  const blockedSiteIds = otherSites.map((site) => site.id);
  const blocked = new Set(blockedSiteIds);
  return {
    available,
    blockedSiteIds,
    allows: (siteId) => available && (siteId === null || !blocked.has(siteId)),
  };
}
