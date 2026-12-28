import type { Prisma } from '@prisma/client';
import {
  LOANER_RETENTION_SELECT,
  loanerDriverRetentionEnd,
} from '../../loaner-vehicles/loaner-driver-retention.js';

/** The columns that name the driver; known damages can name them too. */
const ERASED_DRIVER_DATA = {
  driver_name: null,
  driver_company_name: null,
  driver_address: null,
  driver_phone: null,
  known_damages: null,
  erase_after: null,
} as const;

type TestDriveClient = Pick<Prisma.TransactionClient, 'vehicleTestDrive'>;

/**
 * GDPR erasure: "who drove" stays for authority inquiries as long as for a loaner (AUT-3987). Older drives lose the
 * driver data at once, younger ones are marked for the daily retention job. A marked drive is restricted: only the
 * driver-records read returns its driver.
 */
export async function eraseCustomerTestDrives(
  tx: TestDriveClient,
  input: { tenantId: string; customerId: string; now: Date },
): Promise<void> {
  const { tenantId, customerId, now } = input;
  // site-scope-exempt: a GDPR erasure covers every site
  const drives = await tx.vehicleTestDrive.findMany({
    where: { tenant_id: tenantId, customer_id: customerId },
    select: { id: true, ends_at: true, ...LOANER_RETENTION_SELECT },
  });
  for (const drive of drives) {
    const retainUntil = loanerDriverRetentionEnd(
      drive.ends_at,
      drive.site.legal_entity,
    );
    await tx.vehicleTestDrive.updateMany({
      where: { tenant_id: tenantId, id: drive.id },
      data:
        retainUntil <= now
          ? ERASED_DRIVER_DATA
          : // As for a loaner, only name and address are retained.
            {
              erase_after: retainUntil,
              driver_phone: null,
              known_damages: null,
            },
    });
  }
}

/** Daily retention job: removes the driver data of erased customers once the retention period ended. */
export async function purgeExpiredTestDriveDrivers(
  prisma: TestDriveClient,
  tenantId: string,
  now: Date,
): Promise<number> {
  const result = await prisma.vehicleTestDrive.updateMany({
    where: { tenant_id: tenantId, erase_after: { lte: now } },
    data: ERASED_DRIVER_DATA,
  });
  return result.count;
}
