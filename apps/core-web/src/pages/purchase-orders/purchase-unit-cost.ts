interface PurchaseCostSource {
  cost_price?: number | null;
  vendor_costs?: { vendor_id: string; last_cost: number }[];
}

/** Purchase price (EK): supplier price of the PO vendor first, else catalog cost. Never the retail price. */
export function resolvePurchaseUnitCost(
  item: PurchaseCostSource,
  vendorId: string | undefined,
): number | null {
  const vendorCost = item.vendor_costs?.find((c) => c.vendor_id === vendorId);
  return vendorCost?.last_cost ?? item.cost_price ?? null;
}
