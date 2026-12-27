import { useRef, useState, type RefObject } from 'react'
import type { UseFieldArrayAppend, UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryItem, SalesOrderItem } from '@/api/types'
import { formatLineDecimal } from '@/lib/line-decimal'
import { mergeTargetIndex, raisedQuantity } from './sales-order-counter-entry'
import { EMPTY_LINE_DISCOUNT, type SalesOrderForm } from './sales-order-form'
import { useSalesOrderLineStocks } from './sales-order-stock'
import type { PartSearchHandle } from './use-part-search-opening'

/** Part number and unit of the parts in the lines, by catalog item id. */
export type LineParts = Record<string, { sku?: string; unit?: string | null }>

/**
 * Parts going into the order lines at the counter (AUT-3383): what a pick does, the part number and stock shown
 * under its line, and the search that follows.
 */
export function useCounterEntry({
  form,
  append,
  initialParts,
  siteId,
  storedItems,
  orderId,
  searchRef,
}: {
  form: UseFormReturn<SalesOrderForm>
  append: UseFieldArrayAppend<SalesOrderForm, 'items'>
  /** Parts of stored lines, by catalog item id. */
  initialParts?: LineParts
  siteId?: string | null
  storedItems?: Record<string, SalesOrderItem>
  /** Set for a stored order: its own hold does not count as taken. */
  orderId?: string
  /** Set by a page that opens the search itself, e.g. after the customer is chosen. */
  searchRef?: RefObject<PartSearchHandle | null>
}) {
  const { t } = useTranslation('sales')
  const ownSearchRef = useRef<PartSearchHandle>(null)
  const partSearch = searchRef ?? ownSearchRef
  const [addedParts, setParts] = useState<LineParts>({})
  // Stored parts follow the order: another person's new line brings its own.
  const parts = { ...initialParts, ...addedParts }
  const { stocks, rememberPart } = useSalesOrderLineStocks(siteId, form.watch('items'), storedItems, orderId)

  /** Adds the part, or raises the line that already has it; returns that line. */
  const addPart = (item: InventoryItem) => {
    rememberPart(item)
    setParts((prev) => ({ ...prev, [item.id]: { sku: item.sku, unit: item.unit } }))
    const lines = form.getValues('items')
    const same = mergeTargetIndex(lines, item)
    if (same >= 0) {
      const quantity = raisedQuantity(Number(lines[same].quantity))
      form.setValue(`items.${same}.quantity`, quantity, { shouldDirty: true })
      toast.success(t('orders.create.quantityRaised', { name: item.name, quantity: formatLineDecimal('qty', quantity) }))
      return same
    }
    append(
      {
        catalog_item_id: item.id,
        description: item.name,
        quantity: 1,
        unit_price: Number(item.price),
        price_source: 'COMMON_PRICE',
        ...EMPTY_LINE_DISCOUNT,
      },
      // The search moves the focus to the quantity once it has closed.
      { shouldFocus: false },
    )
    return lines.length
  }

  const openNext = (scanned?: string) => partSearch.current?.open(scanned)

  return { partSearch, addPart, openNext, parts, stocks }
}
