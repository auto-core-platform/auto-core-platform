import * as React from "react"

import { useInventory } from "@/api/inventory"
import type { InventoryItem } from "@/api/types"
import type { InvoiceEditorItem, useInvoiceEditor } from "@/hooks/useInvoiceEditor"

/** A quantity of zero, below zero or not a number is reset to 1 when a part is picked. */
function hasValidQuantity(quantity: number | undefined): boolean {
  return typeof quantity === "number" && Number.isFinite(quantity) && quantity > 0
}

/** The part search for an invoice line: which line it fills and what the user typed. */
export function useInvoicePartSearch(
  updateItem: ReturnType<typeof useInvoiceEditor>["updateItem"],
  items: readonly Pick<InvoiceEditorItem, "quantity">[],
  /** Standard rate of the invoice's legal entity: the first of the server's allowed rates (AUT-4343). */
  defaultTaxRate: number,
) {
  const [partSearchOpen, setPartSearchOpen] = React.useState(false)
  const [activeRowIndex, setActiveRowIndex] = React.useState<number | null>(null)
  const [inventorySearch, setInventorySearch] = React.useState("")
  const { data: inventory } = useInventory({ search: inventorySearch, pageSize: 10 })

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
        tax_rate: defaultTaxRate,
        ...(hasValidQuantity(items[activeRowIndex]?.quantity) ? {} : { quantity: 1 }),
      })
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
