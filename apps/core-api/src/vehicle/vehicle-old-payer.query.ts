import { VehiclePartyRole, type Prisma } from '@prisma/client';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { dateToDay, dayToDate } from './vehicle-party-date.util.js';
import { activeOnDay } from './vehicle-party.query.js';
import { PARTY_CUSTOMER_SUMMARY } from './vehicle-persistence.service.js';
import { PAYER_PARTY_ROLES } from '../invoices/payer/order-payer.js';

type Db = Pick<Prisma.TransactionClient, 'vehicleParty'>;

export type OldPayerCandidate = {
  party_id: string;
  vehicle_id: string;
  owner_since: string;
};

const activeOwner = (today: string) => ({
  role: VehiclePartyRole.OWNER,
  ...activeOnDay(dayToDate(today) as Date),
});

/**
 * AUT-4697: cars whose active payer (BILL_TO or LEASING on `today`) started before the present owner, so it may
 * belong to an earlier one. A payer without a start day counts from the day its row was created, so one added for
 * the present owner is not listed. An owner without a start day says nothing and is skipped.
 *
 * shortcut: reads two dates of every active payer and compares them in memory (Prisma cannot compare two rows);
 * only one page is loaded with names. Move to SQL when a tenant outgrows that.
 */
export async function findOldPayerCandidates(
  db: Db,
  tenantId: string,
  today: string,
): Promise<OldPayerCandidate[]> {
  const rows = await db.vehicleParty.findMany({
    where: {
      tenant_id: tenantId,
      role: { in: PAYER_PARTY_ROLES },
      ...activeOnDay(dayToDate(today) as Date),
    },
    select: {
      id: true,
      vehicle_id: true,
      valid_from: true,
      createdAt: true,
      vehicle: {
        select: {
          parties: {
            where: activeOwner(today),
            select: { valid_from: true },
          },
        },
      },
    },
    orderBy: [{ vehicle_id: 'asc' }, { id: 'asc' }],
  });
  return rows.flatMap((row) => {
    const ownerSince = dateToDay(row.vehicle.parties[0]?.valid_from ?? null);
    const payerSince = dateToDay(row.valid_from) ?? viennaIsoDay(row.createdAt);
    return ownerSince && payerSince < ownerSince
      ? [
          {
            party_id: row.id,
            vehicle_id: row.vehicle_id,
            owner_since: ownerSince,
          },
        ]
      : [];
  });
}

/** The candidates of one page with the car, the payer and the owner, in the candidates' order. */
export async function describeOldPayers(
  db: Db,
  tenantId: string,
  today: string,
  candidates: readonly OldPayerCandidate[],
) {
  if (candidates.length === 0) return [];
  const rows = await db.vehicleParty.findMany({
    where: {
      tenant_id: tenantId,
      id: { in: candidates.map((candidate) => candidate.party_id) },
    },
    include: {
      customer: PARTY_CUSTOMER_SUMMARY,
      vehicle: {
        select: {
          plate: true,
          make: true,
          model: true,
          parties: {
            where: activeOwner(today),
            select: { customer: PARTY_CUSTOMER_SUMMARY },
          },
        },
      },
    },
  });
  const byId = new Map(rows.map((row) => [row.id, row]));
  return candidates.flatMap((candidate) => {
    const row = byId.get(candidate.party_id);
    const owner = row?.vehicle.parties[0];
    if (!row || !owner) return [];
    return [
      {
        ...candidate,
        plate: row.vehicle.plate,
        make: row.vehicle.make,
        model: row.vehicle.model,
        role: row.role,
        payer: row.customer,
        payer_since: dateToDay(row.valid_from),
        owner: owner.customer,
      },
    ];
  });
}
