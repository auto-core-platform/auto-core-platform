import {
  ImportRowAction,
  VehiclePartyRole,
  VehicleRecordSource,
} from '@prisma/client';
import type { ImportJobRow, VehicleParty } from '@prisma/client';

/** Vehicle id to the holder the import row assigned when it created the vehicle. */
export type ImportVehicleOwners = ReadonlyMap<string, string>;

const UNCHANGED_LEEWAY_MS = 1000;

export function importVehicleOwners(
  rows: Pick<ImportJobRow, 'action' | 'entity_id' | 'normalized_json'>[],
): ImportVehicleOwners {
  const owners = new Map<string, string>();
  for (const row of rows) {
    const payload = row.normalized_json as { customer_id?: unknown } | null;
    const customerId = payload?.customer_id;
    if (
      row.action === ImportRowAction.CREATE &&
      row.entity_id &&
      typeof customerId === 'string'
    ) {
      owners.set(row.entity_id, customerId);
    }
  }
  return owners;
}

/**
 * True for the OWNER link the import wrote itself and nobody touched since. A party added by
 * hand or by a later import, or an ended or edited one, is a real reference.
 */
export function isUntouchedImportOwner(
  party: VehicleParty,
  owners: ImportVehicleOwners,
  appliedAt: Date,
): boolean {
  return (
    owners.get(party.vehicle_id) === party.customer_id &&
    party.role === VehiclePartyRole.OWNER &&
    party.source === VehicleRecordSource.LEGACY_IMPORT &&
    party.valid_to === null &&
    party.notes === null &&
    party.createdAt.getTime() <= appliedAt.getTime() + UNCHANGED_LEEWAY_MS &&
    party.updatedAt.getTime() <= party.createdAt.getTime() + UNCHANGED_LEEWAY_MS
  );
}
