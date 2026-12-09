import { useInventory } from "@/api/inventory";
import { useVendors } from "@/api/vendors";
import type { InventoryItem } from "./usePurchaseOrderQuickAdd";

const SUGGESTION_PAGE_SIZE = 20;
const OTHER_BRAND_PAGE_SIZE = 5;

export interface OtherBrandSuggestion {
  item: InventoryItem;
  /** Other vendors that supply the item's brand. */
  vendorNames: string[];
}

/** Parts of the order vendor's brands (API-filtered) plus hits of other brands with their suppliers. */
export function usePartSuggestions(search: string, vendorId: string | undefined) {
  const hasSearch = search.length > 0;
  const { data: inventory } = useInventory({
    search,
    pageSize: SUGGESTION_PAGE_SIZE,
    vendorId,
  });
  const { data: otherInventory } = useInventory(
    { search, pageSize: OTHER_BRAND_PAGE_SIZE, notVendorId: vendorId },
    { enabled: hasSearch && Boolean(vendorId) },
  );
  const otherParts: InventoryItem[] = otherInventory?.data ?? [];
  const { data: vendors } = useVendors(
    { page: 1, pageSize: 100, filters: [] },
    { enabled: hasSearch && otherParts.length > 0 },
  );
  const otherBrandSuggestions: OtherBrandSuggestion[] = otherParts.map((item) => ({
    item,
    vendorNames: (vendors?.data ?? [])
      .filter(
        (vendor) =>
          vendor.id !== vendorId &&
          vendor.supportedBrands?.some((b) => b.name === item.brand),
      )
      .map((vendor) => vendor.name),
  }));

  return {
    filteredInventory: (inventory?.data ?? []) as InventoryItem[],
    otherBrandSuggestions,
  };
}
