import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { conflictingCustomFieldKeys } from '../custom-fields/custom-field-expected.js';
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
      ([field, value]) =>
        // Custom fields are compared key by key under the row lock, not by this column guard.
        field !== 'custom_fields' &&
        value !== undefined &&
        written[field] !== undefined,
    )
    .map(([field, value]) => ({
      OR: [{ [field]: storedForm(field, value) }, { [field]: written[field] }],
    }));
  return conditions.length > 0 ? { AND: conditions } : undefined;
}

/** AUT-4283: refuses a custom field save over a value the editor has not seen. */
export function assertNoVehicleCustomFieldConflict(
  incoming: Record<string, unknown>,
  expected: Record<string, unknown> | undefined,
) {
  return (
    stored: Record<string, unknown>,
    merged: Record<string, unknown>,
  ): void => {
    if (
      conflictingCustomFieldKeys(stored, merged, incoming, expected).length ===
      0
    ) {
      return;
    }
    throw new ConflictException({
      code: VEHICLE_FIELD_CONFLICT_CODE,
      message: 'The vehicle was changed by someone else in the meantime.',
    });
  };
}

/** AUT-4283: values sent with a new owner belong to that owner and survive the change. */
export function keptCustomFieldKeys(
  incoming: Record<string, unknown> | undefined,
): string[] {
  return Object.entries(incoming ?? {})
    .filter(
      ([, value]) => value !== null && value !== undefined && value !== '',
    )
    .map(([key]) => key);
}
