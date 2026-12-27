import { useInventory } from "@/api/inventory";
import type { InventoryItem } from "./usePurchaseOrderQuickAdd";

const SUGGESTION_PAGE_SIZE = 20;
const OTHER_BRAND_PAGE_SIZE = 5;

export interface OtherBrandSuggestion {
  item: InventoryItem;
  /** Other vendors that supply the item's brand. */
  vendorNames: string[];
}

/**
 * Parts of the order vendor's brands (API-filtered) plus hits of other brands with their suppliers.
 * A vendor without brands is not restricted (AUT-4351): every hit is offered.
 */
export function usePartSuggestions(search: string, vendorId: string | undefined, restricted: boolean) {
  const enabled = search.length > 0 && Boolean(vendorId);
  const { data: inventory } = useInventory(
    { search, pageSize: SUGGESTION_PAGE_SIZE, vendorId: restricted ? vendorId : undefined },
    { enabled },
  );
  const { data: otherInventory } = useInventory(
    { search, pageSize: OTHER_BRAND_PAGE_SIZE, notVendorId: vendorId },
    { enabled: enabled && restricted },
  );
  // Deactivated parts with stock stay sellable but cannot be ordered (AUT-3143).
  const orderable = (items: InventoryItem[]) => items.filter((item) => !item.inactive);
  const otherBrandSuggestions: OtherBrandSuggestion[] = orderable((restricted ? otherInventory?.data : undefined) ?? []).map(
    (item: InventoryItem) => ({
      item,
      vendorNames: (item.brand_vendors ?? []).map((vendor) => vendor.name),
    }),
  );

  return {
    filteredInventory: orderable((inventory?.data ?? []) as InventoryItem[]),
    otherBrandSuggestions,
  };
}
