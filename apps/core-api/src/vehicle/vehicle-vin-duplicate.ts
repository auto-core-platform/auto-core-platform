import { ConflictException } from '@nestjs/common';
import { normalizeVehicleVin } from './vehicle-identity.util.js';

export const VEHICLE_VIN_DUPLICATE_CODE = 'VEHICLE_VIN_DUPLICATE';

export type ExistingVinHolder = {
  id: string;
  make: string;
  model: string;
  plate: string | null;
  customer: {
    first_name: string;
    last_name: string;
    company_name: string | null;
  } | null;
};

/**
 * Prisma 7 with the pg adapter does not reliably fill `meta.target`, so only the code is checked here.
 * The tenant-scoped VIN lookup then proves whether the VIN caused the conflict.
 */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'P2002'
  );
}

function customerName(customer: NonNullable<ExistingVinHolder['customer']>) {
  const person = `${customer.first_name} ${customer.last_name}`.trim();
  return customer.company_name?.trim() || person;
}

/** "VW Golf VII, W-12345AB (Max Mustermann)": make and model, plate and owner when known. */
export function describeExistingVehicle(vehicle: ExistingVinHolder): string {
  const owner = vehicle.customer ? customerName(vehicle.customer) : null;
  return [
    `${vehicle.make} ${vehicle.model}`.trim(),
    vehicle.plate?.trim() || null,
  ]
    .filter(Boolean)
    .join(', ')
    .concat(owner ? ` (${owner})` : '');
}

/**
 * Turns the `(tenant_id, vin)` unique violation of a vehicle write into the business error
 * VEHICLE_VIN_DUPLICATE naming the existing vehicle of the same tenant (AUT-1747). Returns
 * without throwing when the error is no VIN conflict, so the caller can map it otherwise.
 */
export async function throwIfVinDuplicate(
  error: unknown,
  findHolder: (vin: string) => Promise<ExistingVinHolder | null>,
  vin: string | null | undefined,
): Promise<void> {
  const normalizedVin = normalizeVehicleVin(vin);
  if (!isUniqueViolation(error) || !normalizedVin) {
    return;
  }
  const existing = await findHolder(normalizedVin);
  if (!existing) {
    return;
  }
  throw new ConflictException({
    code: VEHICLE_VIN_DUPLICATE_CODE,
    message: 'Another vehicle already has this VIN.',
    existingVehicleId: existing.id,
    existingVehicleLabel: describeExistingVehicle(existing),
  });
}
