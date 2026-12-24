import type { PrismaService } from '../prisma/prisma.service.js';
import {
  LOANER_DRIVER_RETENTION_MIN_MONTHS,
  LOANER_RETENTION_SELECT,
  loanerDriverRetentionEnd,
} from './loaner-driver-retention.js';

/** Removes name and address of driver records whose retention ended and that carry no hold (AUT-3987). */
export async function purgeExpiredLoanerDriverRecords(
  prisma: Pick<PrismaService, 'loanerDriverRecord'>,
  tenantId: string,
  now: Date,
): Promise<number> {
  // No record can expire before the shortest configurable period.
  const returnedBefore = new Date(now);
  returnedBefore.setUTCMonth(
    returnedBefore.getUTCMonth() - LOANER_DRIVER_RETENTION_MIN_MONTHS,
  );
  const candidates = await prisma.loanerDriverRecord.findMany({
    where: {
      tenant_id: tenantId,
      anonymised_at: null,
      hold_reason: null,
      returned_at: { lt: returnedBefore },
    },
    select: {
      id: true,
      returned_at: true,
      booking: {
        select: { loaner_vehicle: { select: LOANER_RETENTION_SELECT } },
      },
    },
  });
  const expired = candidates
    .filter(
      (record) =>
        loanerDriverRetentionEnd(
          record.returned_at,
          record.booking.loaner_vehicle.site.legal_entity,
        ) <= now,
    )
    .map((record) => record.id);
  if (expired.length === 0) return 0;
  const result = await prisma.loanerDriverRecord.updateMany({
    // The hold is re-checked: it may have been set since the read.
    where: { tenant_id: tenantId, id: { in: expired }, hold_reason: null },
    data: {
      company_name: null,
      first_name: null,
      last_name: null,
      address_street: null,
      address_zip: null,
      address_city: null,
      address_country: null,
      anonymised_at: now,
    },
  });
  return result.count;
}
