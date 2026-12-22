import { ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

export const VEHICLE_CAMPAIGN_DUPLICATE_CODE =
  'VEHICLE_NOTICE_CAMPAIGN_DUPLICATE';

function duplicateCampaign(): ConflictException {
  return new ConflictException({
    code: VEHICLE_CAMPAIGN_DUPLICATE_CODE,
    message: 'This campaign code is already assigned to the vehicle.',
  });
}

/**
 * One code per vehicle: whatever the type or status, and ignoring case. The advisory lock makes two
 * parallel creations of the same vehicle wait for each other until the transaction ends.
 */
export async function assertCampaignCodeFree(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
  code: string,
): Promise<void> {
  const lockKey = `vehicle-campaign:${tenantId}:${vehicleId}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}::text, 0))`;
  // Compared here: a case-insensitive Prisma filter would read `_` and `%` in a code as wildcards.
  const rows = await tx.vehicleNotice.findMany({
    where: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      external_ref: { not: null },
    },
    select: { external_ref: true },
  });
  const wanted = code.toUpperCase();
  if (rows.some((row) => row.external_ref?.trim().toUpperCase() === wanted)) {
    throw duplicateCampaign();
  }
}

/** The import writes without the lock: its row hits the unique index instead. */
export function toCampaignConflict(error: unknown): never {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  ) {
    throw duplicateCampaign();
  }
  throw error;
}
