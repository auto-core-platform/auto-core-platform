import { WorkshopEstimateStatus, type Prisma } from '@prisma/client';
import { statutoryRetentionYears } from '../common/retention/statutory-retention.js';
import { calendarYearInVienna } from './workshop-estimate-number.helpers.js';

/** Never converted: keep to 31 Dec of document year + 3 (ADR-0025 §10; lawyer to confirm). */
export const WORKSHOP_ESTIMATE_NEVER_CONVERTED_RETENTION_YEARS = 3;

/** End of 31 December in Vienna (CET, UTC+1 in winter), so the cut-off is the local day's end. */
export function endOfDecemberRetention(
  documentYear: number,
  years: number,
): Date {
  return new Date(`${documentYear + years}-12-31T23:59:59.999+01:00`);
}

export function retainUntilAtSend(sentAt: Date): Date {
  return endOfDecemberRetention(
    calendarYearInVienna(sentAt),
    WORKSHOP_ESTIMATE_NEVER_CONVERTED_RETENTION_YEARS,
  );
}

/**
 * When the linked order is invoiced, frozen versions move to the longer period: the sent ones, and those approved
 * without ever being sent (AUT-4737), whose document date is `valid_from`. Only ever extends: a later date already
 * stored is kept. Returns the number of rows changed. Drafts have no document yet and are never touched.
 */
export async function extendEstimateRetentionForInvoicedOrder(
  tx: Prisma.TransactionClient,
  tenantId: string,
  workshopOrderId: string,
): Promise<number> {
  const estimate = await tx.workshopEstimate.findFirst({
    where: { tenant_id: tenantId, workshop_order_id: workshopOrderId },
    select: {
      id: true,
      site: { select: { legal_entity: { select: { country_iso: true } } } },
    },
  });
  if (!estimate) {
    return 0;
  }

  const frozenVersions = await tx.workshopEstimateVersion.findMany({
    where: {
      tenant_id: tenantId,
      estimate_id: estimate.id,
      status: { not: WorkshopEstimateStatus.DRAFT },
      OR: [{ sent_at: { not: null } }, { valid_from: { not: null } }],
    },
    select: { id: true, sent_at: true, valid_from: true },
  });

  // Converted to an invoice: the estimate is kept like a booking voucher of the seller's country.
  const years = statutoryRetentionYears(
    'BOOKING_VOUCHER',
    estimate.site.legal_entity.country_iso,
  );
  const idsByDocumentYear = new Map<number, string[]>();
  for (const version of frozenVersions) {
    const year = calendarYearInVienna((version.sent_at ?? version.valid_from)!);
    idsByDocumentYear.set(year, [
      ...(idsByDocumentYear.get(year) ?? []),
      version.id,
    ]);
  }
  const results = await Promise.all(
    [...idsByDocumentYear].map(([documentYear, ids]) => {
      const target = endOfDecemberRetention(documentYear, years);
      return tx.workshopEstimateVersion.updateMany({
        where: {
          tenant_id: tenantId,
          estimate_id: estimate.id,
          id: { in: ids },
          OR: [{ retain_until: null }, { retain_until: { lt: target } }],
        },
        data: { retain_until: target },
      });
    }),
  );
  return results.reduce((sum, result) => sum + result.count, 0);
}
