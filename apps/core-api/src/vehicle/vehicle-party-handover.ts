import {
  VehiclePartyRole,
  type Prisma,
  type VehicleParty,
} from '@prisma/client';
import { writeSameDayOwnerAudit } from './vehicle-party-audit.js';
import { dateToDay, dayToDate } from './vehicle-party-date.util.js';

/** AUT-4697: these belong to the holder, not to the car. The warranty provider stays with the car. */
export const HAND_OVER_PARTY_ROLES: readonly VehiclePartyRole[] = [
  VehiclePartyRole.BILL_TO,
  VehiclePartyRole.LEASING,
  VehiclePartyRole.DRIVER,
];

type HandOverInput = {
  tenantId: string;
  /** The car's parties as loaded before the handover. */
  timeline: readonly VehicleParty[];
  /** Day of the handover, `YYYY-MM-DD`. */
  effective: string;
  today: string;
  keepPartyIds?: readonly string[];
};

/**
 * `end`: the party runs into the handover and ends that day. `remove`: it started today, on the day of a handover
 * today, so it has no day left to run. `null`: not affected (already over, or started after the handover).
 */
export function handOverAction(
  party: Pick<VehicleParty, 'role' | 'valid_from' | 'valid_to'>,
  effective: string,
  today: string,
): 'end' | 'remove' | null {
  const from = dateToDay(party.valid_from);
  const to = dateToDay(party.valid_to);
  if (!HAND_OVER_PARTY_ROLES.includes(party.role)) return null;
  if (to !== null && to <= effective) return null;
  if (from === null || from < effective) return 'end';
  return from === effective && effective === today ? 'remove' : null;
}

function samePartyFrom(row: VehicleParty, day: string) {
  return {
    tenant_id: row.tenant_id,
    vehicle_id: row.vehicle_id,
    customer_id: row.customer_id,
    role: row.role,
    valid_from: dayToDate(day),
    valid_to: row.valid_to,
    notes: row.notes,
    source: row.source,
  };
}

/**
 * Ends payer, leasing company and driver on the day of the handover; the rows stay as history. A kept party goes on
 * as a new period from that day, so it counts as chosen for the new holder.
 */
export async function handOverPartiesInTx(
  tx: Prisma.TransactionClient,
  input: HandOverInput,
): Promise<void> {
  const keep = new Set(input.keepPartyIds);
  for (const row of input.timeline) {
    const action = handOverAction(row, input.effective, input.today);
    if (action === null || (action === 'remove' && keep.has(row.id))) continue;
    const where = { tenant_id_id: { tenant_id: input.tenantId, id: row.id } };
    if (action === 'remove') {
      await writeSameDayOwnerAudit(tx, input.tenantId, row, null);
      await tx.vehicleParty.delete({ where });
      continue;
    }
    await tx.vehicleParty.update({
      where,
      data: { valid_to: dayToDate(input.effective) },
    });
    if (keep.has(row.id)) {
      await tx.vehicleParty.create({
        data: samePartyFrom(row, input.effective),
      });
    }
  }
}
