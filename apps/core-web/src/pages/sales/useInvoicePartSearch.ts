import * as React from "react"

import { useInventory } from "@/api/inventory"
import { resolvePartsPrices, type ResolvedPartsPrice } from "@/api/parts-pricing"
import type { InventoryItem } from "@/api/types"
import type { InvoiceEditorItem, useInvoiceEditor } from "@/hooks/useInvoiceEditor"

/** A quantity of zero, below zero or not a number is reset to 1 when a part is picked. */
function hasValidQuantity(quantity: number | undefined): boolean {
  return typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0
}

/** The editor fields a resolved price fills. */
function resolvedLineUpdates(price: ResolvedPartsPrice): Partial<InvoiceEditorItem> {
  const discount = Number(price.discount_percent)
  return {
    unit_price: Number(price.unit_price),
    price_source: price.price_source,
    line_discount_type: discount > 0 ? "PERCENTAGE" : null,
    line_discount_value: discount > 0 ? discount : null,
    price_note: {
      groupCode: price.price_group_code,
      ruleName: price.rule_name,
      belowCost: price.below_cost,
      noPrice: price.no_price,
    },
  }
}

/** The part search for an invoice line: which line it fills and what the user typed. */
export function useInvoicePartSearch(
  updateItem: ReturnType<typeof useInvoiceEditor>["updateItem"],
  items: readonly Pick<InvoiceEditorItem, "quantity" | "catalog_item_id">[],
  /** Standard rate of the invoice's legal entity: the first of the server's allowed rates (AUT-4343). */
  defaultTaxRate: number,
  customerId: string | undefined,
) {
  const [partSearchOpen, setPartSearchOpen] = React.useState(false)
  const [activeRowIndex, setActiveRowIndex] = React.useState<number | null>(null)
  const [inventorySearch, setInventorySearch] = React.useState("")
  const { data: inventory } = useInventory({ search: inventorySearch, pageSize: 10 })

  const latestItems = React.useRef(items)
  React.useEffect(() => {
    latestItems.current = items
  })

  /** The server's price for this customer; without an answer the line keeps the list price and the server decides. */
  const applyResolvedPrice = async (index: number, partId: string) => {
    const [price] = await resolvePartsPrices({ customer_id: customerId ?? null, part_ids: [partId] }).catch(() => [])
    if (price && latestItems.current[index]?.catalog_item_id === partId) {
      updateItem(index, resolvedLineUpdates(price))
    }
  }

  const openPartSearch = (index: number) => {
    setActiveRowIndex(index)
    setPartSearchOpen(true)
  }

  const handleSelectPart = (item: InventoryItem) => {
    if (activeRowIndex !== null) {
      updateItem(activeRowIndex, {
        catalog_item_id: item.id,
        sku: item.sku,
        description: item.name,
        unit_price: item.price,
        price_source: "COMMON_PRICE",
        price_note: undefined,
        tax_rate: defaultTaxRate,
        ...(hasValidQuantity(items[activeRowIndex]?.quantity) ? {} : { quantity: 1 }),
      })
      void applyResolvedPrice(activeRowIndex, item.id)
    }
    setPartSearchOpen(false)
    setActiveRowIndex(null)
  }

  return {
    partSearchOpen,
    setPartSearchOpen,
    inventorySearch,
    setInventorySearch,
    inventoryItems: inventory?.data ?? [],
    openPartSearch,
    handleSelectPart,
  }
}
