import { ForbiddenException } from '@nestjs/common';

/** `siteId` value of the Gewährleistung-due list for "all sites the caller may use". */
export const GEWAEHRLEISTUNG_DUE_ALL_SITES = 'ALL';

/**
 * Sites of one Gewährleistung-due request (AUT-1781). No `siteId` keeps the active site; `ALL` is every authorized
 * site; a site id must be one of the authorized sites (403 otherwise). The list never leaves the caller's own sites.
 */
export function resolveGewaehrleistungDueSiteIds(
  requested: string | undefined,
  activeSiteId: string,
  authorizedSiteIds: readonly string[],
): string[] {
  if (requested === undefined) return [activeSiteId];
  if (requested === GEWAEHRLEISTUNG_DUE_ALL_SITES) {
    return [...new Set([activeSiteId, ...authorizedSiteIds])].sort();
  }
  if (!authorizedSiteIds.includes(requested)) {
    throw new ForbiddenException({
      code: 'VEHICLE_STOCK_SITE_ACCESS_DENIED',
      message: 'No access to this site.',
    });
  }
  return [requested];
}
