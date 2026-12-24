import {
  Prisma,
  VehicleInventoryRole,
  VehicleSaleStatus,
  type VehicleStockStatus,
} from '@prisma/client';
import { isDealerStockRole } from './vehicle-sale.guards.js';

/**
 * AUT-2946: a sale undone by a full credit note takes the vehicle back into stock.
 * Rules (decided here, tested in vehicle-sale.reversal.spec.ts):
 * - only an INVOICED sale whose invoice is fully credited by FINALIZED credit notes (net amounts),
 * - only dealer stock (USED, NEW or DEMO snapshot) with a known cost basis: the vehicle returns at that basis,
 * - a sale with a trade-in is blocked: the traded-in vehicle and its allowance need a manual clean-up first,
 * - blocked once the vehicle is no longer the plain customer vehicle of the buyer (resold or reassigned).
 */
export const VEHICLE_SALE_REVERSAL_BLOCKED = {
  notInvoiced: 'VEHICLE_SALE_REVERSAL_NOT_INVOICED',
  notFullyCredited: 'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
  tradeIn: 'VEHICLE_SALE_REVERSAL_TRADE_IN',
  notMarginStock: 'VEHICLE_SALE_REVERSAL_NOT_MARGIN_STOCK',
  vehicleResold: 'VEHICLE_SALE_REVERSAL_VEHICLE_RESOLD',
} as const;

export type VehicleSaleReversalBlockedCode =
  (typeof VEHICLE_SALE_REVERSAL_BLOCKED)[keyof typeof VEHICLE_SALE_REVERSAL_BLOCKED];

export type VehicleSaleReversalFacts = {
  status: VehicleSaleStatus;
  customer_id: string;
  trade_in_purchase_id: string | null;
  inventory_role_snapshot: VehicleInventoryRole | null;
  cost_basis_snapshot: Prisma.Decimal | null;
  invoiceTotalNet: Prisma.Decimal | null;
  finalizedCreditsNet: Prisma.Decimal[];
  vehicle: {
    inventory_role: VehicleInventoryRole | null;
    stock_status: VehicleStockStatus | null;
    customer_id: string | null;
  };
  otherInvoicedSales: number;
};

/** First reason that blocks the reversal, or null when the sale may be taken back. */
export function findReversalBlock(
  facts: VehicleSaleReversalFacts,
): VehicleSaleReversalBlockedCode | null {
  if (facts.status !== VehicleSaleStatus.INVOICED) {
    return VEHICLE_SALE_REVERSAL_BLOCKED.notInvoiced;
  }
  const credited = facts.finalizedCreditsNet.reduce(
    (sum, net) => sum.add(net),
    new Prisma.Decimal(0),
  );
  if (!facts.invoiceTotalNet || credited.lt(facts.invoiceTotalNet)) {
    return VEHICLE_SALE_REVERSAL_BLOCKED.notFullyCredited;
  }
  if (facts.trade_in_purchase_id) {
    return VEHICLE_SALE_REVERSAL_BLOCKED.tradeIn;
  }
  if (
    !isDealerStockRole(facts.inventory_role_snapshot) ||
    facts.cost_basis_snapshot === null
  ) {
    return VEHICLE_SALE_REVERSAL_BLOCKED.notMarginStock;
  }
  const stillBuyersCar =
    facts.vehicle.inventory_role === VehicleInventoryRole.CUSTOMER &&
    facts.vehicle.stock_status === null &&
    facts.vehicle.customer_id === facts.customer_id &&
    facts.otherInvoicedSales === 0;
  return stillBuyersCar ? null : VEHICLE_SALE_REVERSAL_BLOCKED.vehicleResold;
}
