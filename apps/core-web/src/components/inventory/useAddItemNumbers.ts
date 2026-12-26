import * as React from 'react'
import type { CreateInventoryItemInput } from '@/api/inventory'
import { EMPTY_ITEM_NUMBERS, newItemNumbers, type EanConflict, type ItemNumbersValue } from './item-numbers'

/** The "Weitere Nummern" state of the create dialog, including what a refused create hands back. */
export function useAddItemNumbers() {
  const [value, setValue] = React.useState<ItemNumbersValue>(EMPTY_ITEM_NUMBERS)
  const [eanConflict, setEanConflict] = React.useState<EanConflict | null>(null)
  // A payload only carries the successor's id. Several creates can be pending, so keep every part number by id.
  const successorSkus = React.useRef(new Map<string, string>())

  const patch = React.useCallback(
    (next: Partial<ItemNumbersValue>) => setValue((previous) => ({ ...previous, ...next })),
    [],
  )
  const reset = React.useCallback(() => {
    setValue(EMPTY_ITEM_NUMBERS)
    setEanConflict(null)
  }, [])
  const restore = React.useCallback((payload: CreateInventoryItemInput, conflict: EanConflict | null) => {
    const id = payload.superseded_by_id
    setValue({
      ean: payload.ean ?? '',
      oemNumbers: payload.oem_numbers ?? [],
      oemDraft: '',
      successor: id ? { id, sku: successorSkus.current.get(id) ?? id } : null,
    })
    setEanConflict(conflict)
  }, [])
  const payload = () => {
    if (value.successor) successorSkus.current.set(value.successor.id, value.successor.sku)
    return newItemNumbers(value)
  }

  return { value, patch, reset, restore, payload, eanConflict }
}
