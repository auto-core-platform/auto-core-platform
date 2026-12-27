import {
  Prisma,
  VehicleAcquisitionKind,
  VehiclePurchaseStatus,
} from '@prisma/client';

/**
 * A stock car without a known Einstand (AUT-3620): nothing is recorded, or it came in with the
 * opening balance without a price (AUT-4384, stored as 0 until the price is added). Later costs do
 * not make such a car's basis complete. Any other recorded 0 is a value.
 */
export function missingCostWhere(tenantId: string): Prisma.VehicleWhereInput {
  const received = {
    tenant_id: tenantId,
    status: VehiclePurchaseStatus.RECEIVED,
  };
  return {
    OR: [
      { stock_cost_basis: null },
      {
        AND: [
          {
            purchases: {
              some: {
                ...received,
                acquisition_kind: VehicleAcquisitionKind.OPENING_BALANCE,
                purchase_price: 0,
              },
            },
          },
          // A car bought again after that has a priced purchase.
          { purchases: { none: { ...received, purchase_price: { gt: 0 } } } },
        ],
      },
    ],
  };
}

type CyclePurchase = {
  acquisition_kind: VehicleAcquisitionKind;
  purchase_price: Prisma.Decimal;
};

export function isUnpricedOpening(purchase: CyclePurchase): boolean {
  return (
    purchase.acquisition_kind === VehicleAcquisitionKind.OPENING_BALANCE &&
    purchase.purchase_price.isZero()
  );
}

type CostVehicle = {
  stock_cost_basis: Prisma.Decimal | null;
  /** The received purchase of the current cycle, if any. */
  purchases: CyclePurchase[];
};

/** The row value of the same rule: `null` when the Einstand is missing. */
export function knownCostBasis(vehicle: CostVehicle): Prisma.Decimal | null {
  const purchase = vehicle.purchases[0];
  return purchase && isUnpricedOpening(purchase)
    ? null
    : vehicle.stock_cost_basis;
}
