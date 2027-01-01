import { TransactionType, type Prisma } from '@prisma/client';
import { siteDay } from '../common/i18n/vienna-date-time.js';
import { stockOpeningReference } from './stock-opening-import.logic.js';

const OPENING_REFERENCE = stockOpeningReference('');

type CutoverSite = { id: string; timezone: string };

/** The latest opening date per site; its reference ends with the day. */
function latestOpeningDays(
  openings: Array<{ site_id: string; reference_id: string | null }>,
): Map<string, string> {
  const days = new Map<string, string>();
  for (const { site_id: siteId, reference_id: reference } of openings) {
    const day = (reference ?? '').slice(OPENING_REFERENCE.length);
    if (day > (days.get(siteId) ?? '')) days.set(siteId, day);
  }
  return days;
}

/**
 * The day (`YYYY-MM-DD`) from which ACP counts the parts of a site: its opening stock, or its first booking
 * without one. Never later than the first issue in ACP, so an opening booked later does not move it, and never
 * later than today. A site without any booking is missing in the result.
 */
export async function loadSiteCutoverDays(
  db: Pick<Prisma.TransactionClient, 'inventoryTransaction'>,
  tenantId: string,
  sites: readonly CutoverSite[],
  now: Date,
): Promise<Map<string, string>> {
  const siteIds = sites.map((site) => site.id);
  const [openings, firstBookings, firstIssues] = await Promise.all([
    db.inventoryTransaction.groupBy({
      by: ['site_id', 'reference_id'],
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        type: TransactionType.INITIAL_BALANCE,
        reference_id: { startsWith: OPENING_REFERENCE },
      },
    }),
    db.inventoryTransaction.groupBy({
      by: ['site_id'],
      where: { tenant_id: tenantId, site_id: { in: siteIds } },
      _min: { createdAt: true },
    }),
    db.inventoryTransaction.groupBy({
      by: ['site_id'],
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        type: {
          in: [
            TransactionType.SALE_ISSUE,
            TransactionType.WORKSHOP_CONSUMPTION,
          ],
        },
        quantity: { lt: 0 },
      },
      _min: { createdAt: true },
    }),
  ]);
  const openingDays = latestOpeningDays(openings);
  const bookedAt = new Map(
    firstBookings.map((row) => [row.site_id, row._min.createdAt]),
  );
  const issuedAt = new Map(
    firstIssues.map((row) => [row.site_id, row._min.createdAt]),
  );
  return new Map(
    sites.flatMap(({ id, timezone }): Array<[string, string]> => {
      const firstBooking = bookedAt.get(id);
      if (!firstBooking) return [];
      const firstIssue = issuedAt.get(id);
      const days = [
        openingDays.get(id) ?? siteDay(firstBooking, timezone),
        siteDay(now, timezone),
        ...(firstIssue ? [siteDay(firstIssue, timezone)] : []),
      ];
      return [[id, days.sort()[0]]];
    }),
  );
}
