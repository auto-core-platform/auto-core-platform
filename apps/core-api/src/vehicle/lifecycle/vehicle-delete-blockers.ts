import type { Prisma } from '@prisma/client';

/** Why a vehicle cannot be deleted, in the order it is reported (AUT-3642). */
export const VEHICLE_DELETE_BLOCKERS = [
  'VEHICLE_DELETE_HAS_DOCUMENTS',
  'VEHICLE_DELETE_HAS_ORDERS',
  'VEHICLE_DELETE_HAS_TYRES',
  'VEHICLE_DELETE_HAS_HISTORY',
] as const;
export type VehicleDeleteBlocker = (typeof VEHICLE_DELETE_BLOCKERS)[number];

type Probe = (args: {
  where: { tenant_id: string; vehicle_id: string };
  select: { id: true };
}) => Promise<unknown>;

function probes(
  tx: Prisma.TransactionClient,
): ReadonlyArray<readonly [VehicleDeleteBlocker, readonly Probe[]]> {
  const probe = (delegate: unknown): Probe => {
    const model = delegate as { findFirst: Probe };
    return (args) => model.findFirst(args);
  };
  return [
    [
      'VEHICLE_DELETE_HAS_DOCUMENTS',
      [
        probe(tx.invoice),
        probe(tx.salesOrder),
        probe(tx.vehicleSale),
        probe(tx.vehiclePurchase),
        probe(tx.vehicleLedgerEntry),
        probe(tx.vehicleDeposit),
        probe(tx.vehicleNovaEntry),
        probe(tx.legacyDocument),
      ],
    ],
    [
      'VEHICLE_DELETE_HAS_ORDERS',
      [probe(tx.workshopOrder), probe(tx.loanerVehicle)],
    ],
    [
      'VEHICLE_DELETE_HAS_TYRES',
      [
        probe(tx.tyreSet),
        probe(tx.tyreMeasurement),
        probe(tx.tyreSetOutboundAssignment),
      ],
    ],
    [
      'VEHICLE_DELETE_HAS_HISTORY',
      [
        probe(tx.vehicleInspectionRecord),
        probe(tx.inspectionReportIdentity),
        probe(tx.inspectionExchangeImport),
        probe(tx.externalInspectionResult),
        probe(tx.inspectionMeasurementIdentity),
        probe(tx.inspectionMeasurementImport),
        probe(tx.inspectionMeasurement),
        probe(tx.vehicleNotice),
        probe(tx.vehicleValuationSnapshot),
        probe(tx.vehicleMedia),
        probe(tx.vehicleDocument),
        probe(tx.vehicleListing),
        probe(tx.staffTask),
        probe(tx.pickerlContactLog),
        probe(tx.vehicleArrivalCheck),
      ],
    ],
  ];
}

/** First blocker of a vehicle, or null when nothing but its own master data hangs on it. */
export async function findVehicleDeleteBlocker(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
): Promise<VehicleDeleteBlocker | null> {
  const args = {
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    select: { id: true as const },
  };
  for (const [blocker, group] of probes(tx)) {
    // One after the other: an interactive transaction has a single connection.
    for (const find of group) {
      if (await find(args)) return blocker;
    }
  }
  // A current, hand-entered party goes with the vehicle; an ended or imported one is its history.
  const partyHistory = await tx.vehicleParty.findFirst({
    where: {
      ...args.where,
      OR: [{ source: { not: 'MANUAL' } }, { valid_to: { not: null } }],
    },
    select: args.select,
  });
  return partyHistory ? 'VEHICLE_DELETE_HAS_HISTORY' : null;
}
