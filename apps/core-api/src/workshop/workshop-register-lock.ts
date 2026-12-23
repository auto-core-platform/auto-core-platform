import type { Prisma } from '@prisma/client';
import { normalizeVehicleVin } from '../vehicle/vehicle-identity.util.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import type { RegisterIntakeDto } from './dto/register-intake.dto.js';

type BoundExecuteRaw = (
  query: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown>;

/**
 * AUT-4016: serializes quick registrations of one plate or VIN until commit, so a parallel twin request reads the
 * vehicle the first one created and answers 409 instead of creating a second customer and vehicle.
 * Every request takes the plate before the VIN, so two requests cannot deadlock.
 */
export async function lockRegisterIntake(
  tx: Prisma.TransactionClient,
  tenantId: string,
  dto: Pick<RegisterIntakeDto, 'plate' | 'vin'>,
): Promise<void> {
  const executeRaw = tx['$executeRaw'].bind(tx) as BoundExecuteRaw;
  const identities = [
    ['plate', normalizePlate(dto.plate)],
    ['vin', normalizeVehicleVin(dto.vin)],
  ] as const;
  for (const [kind, value] of identities) {
    if (value === null) continue;
    const key = `workshop_register:${tenantId}:${kind}:${value}`;
    await executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`;
  }
}
