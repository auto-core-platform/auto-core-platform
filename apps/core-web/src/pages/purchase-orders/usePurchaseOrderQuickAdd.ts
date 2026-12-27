import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { getErrorMessage } from "@/lib/error-utils";
import { useAddPOItems, useUpdatePOItem } from "@/api/purchase-orders";
import { usePartSuggestions } from "./usePartSuggestions";
import { useOtherBrandConfirm } from "@/features/vendor-brand/use-other-brand-confirm";
import { resolvePurchaseUnitCost } from "./purchase-unit-cost";
import { checkQuantity } from "./quantity-input";
import { formatQuantity } from "@/lib/format";
import type { InventoryItem as InventoryApiItem, PurchaseOrder, PurchaseOrderItem } from "@/api/types";

export interface InventoryItem {
  id: string;
  name: string;
  sku: string;
  cost_price?: number | null;
  vendor_costs?: { vendor_id: string; last_cost: number }[];
  quantity_available: number;
  quantity_on_order?: number;
  on_order_sources?: OnOrderSource[];
  brand: string;
  unit?: string;
  /** Vendors supplying the brand (other-brand search hits only). */
  brand_vendors?: { id: string; name: string }[];
  /** Deactivated (AUT-3143): not offered for ordering. */
  inactive?: boolean;
}

export type OnOrderSource = Pick<
  NonNullable<InventoryApiItem["on_order_sources"]>[number],
  "kind" | "id" | "number" | "quantity" | "partner_name"
>;

interface StagedPOItem {
  id: string;
  name: string;
  sku: string;
  unit: string | undefined;
  unitCost: number | null;
  onOrderSources: OnOrderSource[];
}

export function useMergeFeedback() {
  const [highlightedRowId, setHighlightedRowId] = useState<string | null>(null);
  const [poppedQtyRowId, setPoppedQtyRowId] = useState<string | null>(null);
  const rowFlashTimeoutRef = useRef<number | null>(null);
  const qtyPopTimeoutRef = useRef<number | null>(null);

  function triggerMergeFeedback(itemId: string) {
    if (rowFlashTimeoutRef.current) {
      window.clearTimeout(rowFlashTimeoutRef.current);
    }
    if (qtyPopTimeoutRef.current) {
      window.clearTimeout(qtyPopTimeoutRef.current);
    }
    setHighlightedRowId(itemId);
    setPoppedQtyRowId(itemId);
    rowFlashTimeoutRef.current = window.setTimeout(() => {
      setHighlightedRowId(null);
    }, 500);
    qtyPopTimeoutRef.current = window.setTimeout(() => {
      setPoppedQtyRowId(null);
    }, 240);
  }

  return { highlightedRowId, poppedQtyRowId, triggerMergeFeedback };
}

export function usePurchaseOrderQuickAdd({
  po,
  id,
  onMerged,
}: {
  po: PurchaseOrder | undefined;
  id: string | undefined;
  onMerged: (itemId: string) => void;
}) {
  const { t } = useTranslation("finance");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [newQty, setNewQty] = useState("1");
  const [stagedItem, setStagedItem] = useState<StagedPOItem | null>(null);
  const [showSuggestions, setShowSuggestions] = useState(false);

  const itemInputRef = useRef<HTMLInputElement | null>(null);
  const qtyInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim());
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [searchQuery]);

  const vendorBrandNames =
    po?.vendor?.supportedBrands?.map((b) => b.name) ?? [];

  const { filteredInventory, otherBrandSuggestions } = usePartSuggestions(
    debouncedSearchQuery,
    po?.vendor_id,
    vendorBrandNames.length > 0,
  );
  const otherBrand = useOtherBrandConfirm();

  const addItems = useAddPOItems();
  const updateItem = useUpdatePOItem();

  function stagePart(item: InventoryItem) {
    setStagedItem({
      id: item.id,
      name: item.name,
      sku: item.sku,
      unit: item.unit,
      unitCost: resolvePurchaseUnitCost(item, po?.vendor_id),
      onOrderSources: item.on_order_sources ?? [],
    });
    setSearchQuery(`${item.sku} · ${item.name}`);
    setDebouncedSearchQuery("");
    setNewQty("1");
    setShowSuggestions(false);
    requestAnimationFrame(() => {
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
    });
  }

  function clearQuickEntry() {
    setSearchQuery("");
    setDebouncedSearchQuery("");
    setStagedItem(null);
    setNewQty("1");
    requestAnimationFrame(() => itemInputRef.current?.focus());
  }

  function mergeIntoExisting(orderId: string, existingItem: PurchaseOrderItem, qty: number) {
    const newTotalQty = Math.round((Number(existingItem.quantity) + qty) * 1000) / 1000;
    updateItem.mutate(
      {
        orderId,
        itemId: existingItem.id,
        updates: { quantity: newTotalQty },
      },
      {
        onSuccess: () => {
          toast.success(t("purchaseOrders.detail.toast.quantityUpdated", { qty: formatQuantity(newTotalQty) }));
          onMerged(existingItem.id);
          clearQuickEntry();
        },
        onError: (error) => {
          toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.updateItemFailed")));
        },
      },
    );
  }

  function addNewLine(
    orderId: string,
    item: StagedPOItem,
    unitCost: number | null,
    qty: number,
    confirmOtherBrands?: boolean,
  ) {
    addItems.mutate(
      {
        orderId,
        confirmOtherBrands,
        items: [
          {
            catalogItemId: item.id,
            quantity: qty,
            // No known purchase price: the line is created unpriced (marked "EK fehlt"), never at retail price.
            ...(unitCost === null ? {} : { unitCost }),
          },
        ],
      },
      {
        onSuccess: () => {
          toast.success(t("purchaseOrders.detail.toast.itemAdded"));
          clearQuickEntry();
        },
        onError: (error) => {
          if (otherBrand.ask(error, () => addNewLine(orderId, item, unitCost, qty, true))) return;
          toast.error(getErrorMessage(error, t("purchaseOrders.detail.toast.addItemFailed")));
        },
      },
    );
  }

  const qtyCheck = checkQuantity(newQty, stagedItem?.unit);

  function confirmAddItem() {
    if (!stagedItem || !id || !po) return;
    const qty = qtyCheck.value;
    // The reason is already shown at the field.
    if (qty === null) return;

    const existingItem = po.items.find(
      (item: PurchaseOrderItem) => item.catalog_item_id === stagedItem.id,
    );

    if (existingItem) {
      mergeIntoExisting(id, existingItem, qty);
    } else {
      addNewLine(id, stagedItem, stagedItem.unitCost, qty);
    }
  }

  const changeSearch = (value: string) => {
    if (stagedItem) {
      setStagedItem(null);
    }
    setSearchQuery(value);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const firstPart = filteredInventory?.[0];
      if (firstPart) {
        stagePart(firstPart);
      }
    }
  };

  const handleQtyKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      confirmAddItem();
    }
  };

  return {
    searchQuery,
    debouncedSearchQuery,
    newQty,
    setNewQty,
    qtyError: stagedItem ? qtyCheck.error : null,
    stagedItem,
    showSuggestions,
    setShowSuggestions,
    itemInputRef,
    qtyInputRef,
    filteredInventory,
    otherBrandSuggestions,
    otherBrand,
    vendorName: po?.vendor?.name,
    hasVendorBrands: vendorBrandNames.length > 0,
    vendorId: po?.vendor_id,
    isAdding: addItems.isPending,
    stagePart,
    confirmAddItem,
    changeSearch,
    handleSearchKeyDown,
    handleQtyKeyDown,
  };
}

export type PurchaseOrderQuickAdd = ReturnType<typeof usePurchaseOrderQuickAdd>;
