import type { Prisma } from '@prisma/client';
import type { VehicleExpectedValuesDto } from './dto/vehicle-expected-values.dto.js';

export const VEHICLE_FIELD_CONFLICT_CODE = 'VEHICLE_FIELD_CONFLICT';

function storedForm(field: string, value: unknown): unknown {
  if (field !== 'first_registration_date' || typeof value !== 'string') {
    return value;
  }
  return new Date(`${value.slice(0, 10)}T00:00:00.000Z`);
}

/**
 * Where-guard for the fields being written: each must still hold the value the editor saw,
 * or already the value being written. Undefined when there is nothing to guard.
 */
export function buildExpectedValuesWhere(
  expected: VehicleExpectedValuesDto | undefined,
  data: Prisma.VehicleUncheckedUpdateManyInput,
): Prisma.VehicleWhereInput | undefined {
  const written = data as Record<string, unknown>;
  const conditions = Object.entries(expected ?? {})
    .filter(
      ([field, value]) => value !== undefined && written[field] !== undefined,
    )
    .map(([field, value]) => ({
      OR: [{ [field]: storedForm(field, value) }, { [field]: written[field] }],
    }));
  return conditions.length > 0 ? { AND: conditions } : undefined;
}
