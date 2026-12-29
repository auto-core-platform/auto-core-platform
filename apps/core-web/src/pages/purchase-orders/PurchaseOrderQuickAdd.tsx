import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Command,
  CommandList,
  CommandItem,
  CommandEmpty,
  CommandGroup,
} from "@/components/ui/command";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { formatNumber } from "@/lib/format";
import { fieldInvalidProps } from "@/components/ui/field-error";
import { QuantityErrorMessage } from "./QuantityError";
import { OtherBrandDialog } from "@/features/vendor-brand/OtherBrandDialog";
import { resolvePurchaseUnitCost } from "./purchase-unit-cost";
import { SupplierArticleHint } from "./SupplierArticleHint";
import type { OtherBrandSuggestion } from "./usePartSuggestions";
import type { InventoryItem, OnOrderSource, PurchaseOrderQuickAdd as QuickAdd } from "./usePurchaseOrderQuickAdd";
import { formatUnitPrice } from "@/lib/unit-price";

/** Already ordered or in transit: one line per open order or shipped transfer, linked to the document. */
function AlreadyOrderedHint({ sources }: { sources: OnOrderSource[] }) {
  const { t } = useTranslation("finance");
  if (sources.length === 0) return null;
  return (
    <ul role="status" data-testid="po-already-ordered-hint" className="mt-2 space-y-1 text-xs text-warning">
      {sources.map((source) => {
        const isOrder = source.kind === "PURCHASE_ORDER";
        return (
          <li key={`${source.kind}-${source.id}`}>
            <Link
              to={isOrder ? `/purchase-orders/${source.id}` : `/stock-transfers/${source.id}`}
              className="underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
            >
              {t(isOrder ? "purchaseOrders.detail.alreadyOrderedPurchaseOrder" : "purchaseOrders.detail.alreadyOrderedTransfer", {
                qty: formatNumber(source.quantity),
                partner: source.partner_name ?? "",
                number: source.number,
              })}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function unitCostText(t: TFunction<"finance">, cost: number | null) {
  return cost === null
    ? t("purchaseOrders.detail.unitCostMissing")
    : t("purchaseOrders.detail.unitCostLabel", { price: formatUnitPrice(cost) });
}

function OtherBrandGroup({
  suggestions,
  vendorName,
  onSelect,
}: {
  suggestions: OtherBrandSuggestion[];
  vendorName: string | undefined;
  onSelect: (item: InventoryItem) => void;
}) {
  const { t } = useTranslation("finance");
  return (
    <CommandGroup heading={t("purchaseOrders.detail.otherBrandsGroup", { vendor: vendorName })}>
      {suggestions.map(({ item, vendorNames }) => (
        <CommandItem
          key={item.id}
          value={`other ${item.sku} ${item.name}`}
          onSelect={() => onSelect(item)}
          data-testid="po-other-brand-suggestion"
          className="min-h-11 text-muted-foreground"
        >
          <div className="min-w-0">
            <div className="text-xs font-medium">{item.sku}</div>
            <div className="truncate text-xs">{item.name}</div>
            <div className="text-xs">
              {vendorNames.length > 0
                ? t("purchaseOrders.detail.otherBrandHint", {
                    vendors:
                      vendorNames.length > 1
                        ? `${vendorNames[0]} +${vendorNames.length - 1}`
                        : vendorNames[0],
                  })
                : t("purchaseOrders.detail.otherBrandNoVendor", { brand: item.brand })}
            </div>
          </div>
        </CommandItem>
      ))}
    </CommandGroup>
  );
}

function NoVendorBrandsHint({ vendorName, vendorId }: { vendorName: string | undefined; vendorId: string | undefined }) {
  const { t } = useTranslation("finance");
  return (
    <div role="status" data-testid="po-no-vendor-brands-hint" className="border-b px-3 py-2 text-xs text-muted-foreground">
      <span>{t("purchaseOrders.detail.noVendorBrands", { vendor: vendorName ?? "" })} </span>
      {vendorId && (
        <Link
          to={`/vendors/${vendorId}?tab=brands`}
          className="font-medium text-foreground underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center"
        >
          {t("purchaseOrders.detail.noVendorBrandsLink")}
        </Link>
      )}
    </div>
  );
}

function PartSuggestions({
  items,
  otherBrandSuggestions,
  vendorName,
  vendorId,
  hasVendorBrands,
  onSelect,
}: {
  items: InventoryItem[];
  otherBrandSuggestions: OtherBrandSuggestion[];
  vendorName: string | undefined;
  vendorId: string | undefined;
  hasVendorBrands: boolean;
  onSelect: (item: InventoryItem) => void;
}) {
  const { t } = useTranslation("finance");

  return (
    <div className="absolute left-0 top-full z-20 mt-1 w-full rounded-md border bg-popover shadow-md">
      {!hasVendorBrands && <NoVendorBrandsHint vendorName={vendorName} vendorId={vendorId} />}
      <Command shouldFilter={false}>
        <CommandList className="max-h-64">
          {items.length === 0 && otherBrandSuggestions.length === 0 && (
            <CommandEmpty>{t("purchaseOrders.detail.noPartsForBrands")}</CommandEmpty>
          )}
          {items.length > 0 && (
            <CommandGroup heading={t("purchaseOrders.detail.partsGroup")}>
              {items.map((item) => (
                <CommandItem
                  key={item.id}
                  value={`${item.sku} ${item.name}`}
                  className="min-h-11"
                  onSelect={() => onSelect(item)}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-medium">
                        {item.sku}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {item.name}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs text-muted-foreground">
                      <div>{unitCostText(t, resolvePurchaseUnitCost(item, vendorId))}</div>
                      <div>{t("shared.stock", { count: item.quantity_available })}</div>
                      {(item.quantity_on_order ?? 0) > 0 && (
                        <div className="font-medium text-foreground">
                          {t("purchaseOrders.detail.onOrderSuggestion", { qty: formatNumber(item.quantity_on_order ?? 0) })}
                        </div>
                      )}
                    </div>
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {otherBrandSuggestions.length > 0 && (
            <OtherBrandGroup suggestions={otherBrandSuggestions} vendorName={vendorName} onSelect={onSelect} />
          )}
        </CommandList>
      </Command>
    </div>
  );
}

export function QuickAddBar({ quickAdd }: { quickAdd: QuickAdd }) {
  const { t } = useTranslation("finance");
  const {
    itemInputRef,
    qtyInputRef,
    searchQuery,
    debouncedSearchQuery,
    newQty,
    setNewQty,
    qtyError,
    stagedItem,
    showSuggestions,
    setShowSuggestions,
    filteredInventory,
    otherBrandSuggestions,
    otherBrand,
    vendorName,
    hasVendorBrands,
    vendorId,
    isAdding,
    stagePart,
    confirmAddItem,
    changeSearch,
    handleSearchKeyDown,
    handleQtyKeyDown,
  } = quickAdd;

  return (
    <div className="border-t bg-muted/40 px-4 py-2">
      <div className="grid grid-cols-[1fr_auto] gap-2 sm:grid-cols-[1fr_70px_auto]">
        <div className="relative max-sm:col-span-2">
          <Input
            ref={itemInputRef}
            value={searchQuery}
            onChange={(e) => changeSearch(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            onFocus={() => setShowSuggestions(true)}
            placeholder={t("purchaseOrders.detail.searchPartsPlaceholder")}
            className="h-8 text-xs"
          />
          {showSuggestions && debouncedSearchQuery && (
            <PartSuggestions
              items={filteredInventory}
              otherBrandSuggestions={otherBrandSuggestions}
              vendorName={vendorName}
              vendorId={vendorId}
              hasVendorBrands={hasVendorBrands}
              onSelect={stagePart}
            />
          )}
        </div>

        <Input
          ref={qtyInputRef}
          value={newQty}
          onChange={(e) => setNewQty(e.target.value)}
          onKeyDown={handleQtyKeyDown}
          placeholder={t("purchaseOrders.detail.qtyPlaceholder")}
          className="h-8 text-xs text-right"
          disabled={!stagedItem}
          inputMode="decimal"
          aria-label={t("purchaseOrders.detail.qtyPlaceholder")}
          {...fieldInvalidProps("po-quick-add-qty-error", qtyError)}
        />
        <Button
          type="button"
          size="sm"
          data-action-id={ENTITY_ACTION_IDS.purchaseOrderQuickAdd}
          className="h-8 px-3 text-xs"
          onClick={confirmAddItem}
          disabled={!stagedItem || isAdding}
        >
          {isAdding ? "..." : t("purchaseOrders.detail.addButton")}
        </Button>
      </div>
      <QuantityErrorMessage id="po-quick-add-qty-error" error={qtyError} className="text-right" />
      {stagedItem && <SupplierArticleHint vendorId={vendorId} catalogItemId={stagedItem.id} />}
      {stagedItem && <AlreadyOrderedHint sources={stagedItem.onOrderSources} />}
      <OtherBrandDialog brand={otherBrand} actionId={ENTITY_ACTION_IDS.purchaseOrderQuickAdd} />
    </div>
  );
}
