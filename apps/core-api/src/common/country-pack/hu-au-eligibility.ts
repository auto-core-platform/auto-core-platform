import type { Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'legalEntity' | 'site'>;

/**
 * AUT-4309: whether a vehicle may get a German HU/AU date. The tenant needs a German legal entity
 * and the vehicle must not stand at a site of another country. A vehicle without a site counts: once
 * it carries the date, it follows the HU/AU (see `hu_au_applies`).
 */
export async function loadHuAuEligibility(
  db: Db,
  tenantId: string,
): Promise<(siteId: string | null) => boolean> {
  const entities = await db.legalEntity.findMany({
    where: { tenant_id: tenantId },
    select: { id: true, country_iso: true },
  });
  if (!entities.some((entity) => entity.country_iso === 'DE')) {
    return () => false;
  }
  const otherEntityIds = entities
    .filter((entity) => entity.country_iso !== 'DE')
    .map((entity) => entity.id);
  const otherSites =
    otherEntityIds.length === 0
      ? []
      : await db.site.findMany({
          where: {
            tenant_id: tenantId,
            legal_entity_id: { in: otherEntityIds },
          },
          select: { id: true },
        });
  const blocked = new Set(otherSites.map((site) => site.id));
  return (siteId) => siteId === null || !blocked.has(siteId);
}
