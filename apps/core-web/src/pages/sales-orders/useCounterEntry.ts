import { useRef, type RefObject } from 'react'
import type { UseFieldArrayAppend, UseFormReturn } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryItem } from '@/api/types'
import { formatLineDecimal } from '@/lib/line-decimal'
import { mergeTargetIndex } from './sales-order-counter-entry'
import { EMPTY_LINE_DISCOUNT, type SalesOrderForm } from './sales-order-form'
import type { PartSearchHandle } from './use-part-search-opening'

/** Parts going into the order lines at the counter (AUT-3383): the search between lines and what a pick does. */
export function useCounterEntry(
  form: UseFormReturn<SalesOrderForm>,
  append: UseFieldArrayAppend<SalesOrderForm, 'items'>,
  /** Set by a page that opens the search itself, e.g. after the customer is chosen. */
  searchRef?: RefObject<PartSearchHandle | null>,
) {
  const { t } = useTranslation('sales')
  const ownSearchRef = useRef<PartSearchHandle>(null)
  const partSearch = searchRef ?? ownSearchRef

  /** Adds the part, or raises the line that already has it; returns that line. */
  const addPart = (item: InventoryItem) => {
    const lines = form.getValues('items')
    const same = mergeTargetIndex(lines, item)
    if (same >= 0) {
      const quantity = Number(lines[same].quantity) + 1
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

  return { partSearch, addPart, openNext }
}
