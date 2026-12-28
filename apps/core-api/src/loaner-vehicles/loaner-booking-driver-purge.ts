import { LoanerDriverHoldReason } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { LOANER_LICENCE_RETENTION_DAYS } from './loaner.constants.js';
import {
  LOANER_DRIVER_RETENTION_MIN_MONTHS,
  LOANER_RETENTION_SELECT,
  loanerDriverRetentionEnd,
} from './loaner-driver-retention.js';

const NO_LICENCE_DATA = {
  licence_class: null,
  licence_valid_until: null,
  licence_no_expiry: false,
};

const HAS_LICENCE_DATA = [
  { licence_class: { not: null } },
  { licence_valid_until: { not: null } },
  { licence_no_expiry: true },
];

type Client = Pick<PrismaService, 'loanerBooking' | 'loanerBookingDriver'>;

/**
 * Licence class and validity go 30 days after the return (AUT-3990). A damage counts as open when the loan found a
 * new one at return (the app has no way to close it) or a hold says so; then they stay as long as the driver data.
 */
async function purgeLicenceData(prisma: Client, tenantId: string, now: Date) {
  const cutoff = new Date(now);
  cutoff.setUTCDate(cutoff.getUTCDate() - LOANER_LICENCE_RETENTION_DAYS);
  const result = await prisma.loanerBookingDriver.updateMany({
    where: {
      tenant_id: tenantId,
      OR: HAS_LICENCE_DATA,
      booking: {
        returned_at: { lte: cutoff },
        damages: { none: { phase: 'RETURN' } },
        driver_records: {
          none: { hold_reason: LoanerDriverHoldReason.OPEN_DAMAGE },
        },
      },
    },
    data: NO_LICENCE_DATA,
  });
  return result.count;
}

/** Name and address of further drivers follow the driver retention of AUT-3987, and any hold on the loan. */
async function purgeDriverIdentities(
  prisma: Client,
  tenantId: string,
  now: Date,
) {
  const returnedBefore = new Date(now);
  returnedBefore.setUTCMonth(
    returnedBefore.getUTCMonth() - LOANER_DRIVER_RETENTION_MIN_MONTHS,
  );
  const unheld = {
    returned_at: { lt: returnedBefore },
    driver_records: { none: { hold_reason: { not: null } } },
  };
  const candidates = await prisma.loanerBooking.findMany({
    where: {
      tenant_id: tenantId,
      ...unheld,
      drivers: {
        some: { OR: [{ name: { not: null } }, ...HAS_LICENCE_DATA] },
      },
    },
    select: {
      id: true,
      returned_at: true,
      loaner_vehicle: { select: LOANER_RETENTION_SELECT },
    },
  });
  const expired = candidates
    .filter(
      (booking) =>
        booking.returned_at &&
        loanerDriverRetentionEnd(
          booking.returned_at,
          booking.loaner_vehicle.site.legal_entity,
        ) <= now,
    )
    .map((booking) => booking.id);
  if (expired.length === 0) return 0;
  const result = await prisma.loanerBookingDriver.updateMany({
    // The hold is re-checked: it may have been set since the read.
    where: {
      tenant_id: tenantId,
      booking_id: { in: expired },
      booking: unheld,
    },
    data: {
      name: null,
      address_street: null,
      address_zip: null,
      address_city: null,
      address_country: null,
      ...NO_LICENCE_DATA,
    },
  });
  return result.count;
}

/** Daily retention of the drivers stored at hand-over; returns how many rows were changed. */
export async function purgeExpiredLoanerBookingDrivers(
  prisma: Client,
  tenantId: string,
  now: Date,
): Promise<number> {
  const licences = await purgeLicenceData(prisma, tenantId, now);
  return licences + (await purgeDriverIdentities(prisma, tenantId, now));
}
