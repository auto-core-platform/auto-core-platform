import {
  VehicleAcquisitionKind,
  VehicleInventoryRole,
  VehiclePurchaseStatus,
  VehicleStockStatus,
} from '@prisma/client';

/**
 * AUT-3576: a received purchase is cancelled by a counter booking; nothing is deleted.
 * Rules (tested in vehicle-purchase.reversal.spec.ts):
 * - only a RECEIVED direct purchase (a trade-in belongs to its sale and is cancelled with its take-back),
 * - only while the vehicle is unsold and still in the stock cycle this purchase opened (a later
 *   intake or a sale take-back starts a new one),
 * - an opening-balance car (AUT-4384) also must have no workshop cost and must not have moved,
 * - open preparation or reservation must be closed first (a sale draft does not have to be cancelled, so it does
 *   not block; it can no longer be finalized once the vehicle left stock),
 * - the period of the receipt must be open (checked by the service: FISCAL_PERIOD_LOCKED).
 */
export const VEHICLE_PURCHASE_REVERSAL_BLOCKED = {
  notReceived: 'VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED',
  tradeIn: 'VEHICLE_PURCHASE_REVERSAL_TRADE_IN',
  vehicleSold: 'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD',
  inPrep: 'VEHICLE_PURCHASE_REVERSAL_IN_PREP',
  reserved: 'VEHICLE_PURCHASE_REVERSAL_RESERVED',
  workshopCost: 'VEHICLE_PURCHASE_REVERSAL_WORKSHOP_COST',
  moved: 'VEHICLE_PURCHASE_REVERSAL_MOVED',
  bankPaid: 'VEHICLE_PURCHASE_REVERSAL_BANK_PAID',
} as const;

export type VehiclePurchaseReversalRuleCode =
  (typeof VEHICLE_PURCHASE_REVERSAL_BLOCKED)[keyof typeof VEHICLE_PURCHASE_REVERSAL_BLOCKED];

export type VehiclePurchaseReversalFacts = {
  status: VehiclePurchaseStatus;
  acquisition_kind: VehicleAcquisitionKind;
  received_at: Date | null;
  vehicle: {
    inventory_role: VehicleInventoryRole;
    stock_status: VehicleStockStatus | null;
    reserved_for_customer_id: string | null;
    stock_received_at: Date | null;
  } | null;
  /** Invoiced or reversed sales of the vehicle since this receipt. */
  salesSinceReceipt: number;
  /** Only for an opening-balance purchase: workshop cost booked, or the car left its site or lot. */
  opening?: { workshopCosts: number; moved: boolean };
};

/** First rule that blocks the cancellation, or null. */
export function findPurchaseReversalBlock(
  facts: VehiclePurchaseReversalFacts,
): VehiclePurchaseReversalRuleCode | null {
  const blocked = VEHICLE_PURCHASE_REVERSAL_BLOCKED;
  if (facts.status !== VehiclePurchaseStatus.RECEIVED) {
    return blocked.notReceived;
  }
  if (facts.acquisition_kind === VehicleAcquisitionKind.TRADE_IN) {
    return blocked.tradeIn;
  }
  return findStockCycleBlock(facts);
}

/**
 * The stock rules of the cancellation: unsold, same stock cycle, no open preparation or reservation.
 * A trade-in returned with its sale take-back uses them too (AUT-4418).
 */
export function findStockCycleBlock(
  facts: Omit<VehiclePurchaseReversalFacts, 'status' | 'acquisition_kind'>,
): VehiclePurchaseReversalRuleCode | null {
  const blocked = VEHICLE_PURCHASE_REVERSAL_BLOCKED;
  const { vehicle } = facts;
  const inStock =
    vehicle !== null &&
    vehicle.inventory_role !== VehicleInventoryRole.CUSTOMER &&
    vehicle.stock_status !== null &&
    vehicle.stock_status !== VehicleStockStatus.SOLD;
  // The intake sets both dates to the same value.
  const sameCycle =
    inStock &&
    vehicle.stock_received_at?.getTime() === facts.received_at?.getTime();
  if (!sameCycle || facts.salesSinceReceipt > 0) {
    return blocked.vehicleSold;
  }
  if (vehicle.stock_status === VehicleStockStatus.IN_PREP) {
    return blocked.inPrep;
  }
  const reserved =
    vehicle.stock_status === VehicleStockStatus.RESERVED ||
    vehicle.reserved_for_customer_id !== null;
  if (reserved) return blocked.reserved;
  return findOpeningBlock(facts.opening);
}

function findOpeningBlock(
  opening: VehiclePurchaseReversalFacts['opening'],
): VehiclePurchaseReversalRuleCode | null {
  if (!opening) return null;
  if (opening.workshopCosts > 0) {
    return VEHICLE_PURCHASE_REVERSAL_BLOCKED.workshopCost;
  }
  return opening.moved ? VEHICLE_PURCHASE_REVERSAL_BLOCKED.moved : null;
}
