import * as React from 'react'
import type { CreateInventoryItemInput } from '@/api/inventory'
import { EMPTY_ITEM_NUMBERS, newItemNumbers, type EanConflict, type ItemNumbersValue, type SuccessorRef } from './item-numbers'

/** The "Weitere Nummern" state of the create dialog, including what a refused create hands back. */
export function useAddItemNumbers() {
  const [value, setValue] = React.useState<ItemNumbersValue>(EMPTY_ITEM_NUMBERS)
  const [eanConflict, setEanConflict] = React.useState<EanConflict | null>(null)
  // The payload only carries the successor's id; its part number is kept for reopening.
  const submitted = React.useRef<SuccessorRef | null>(null)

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
      successor: submitted.current?.id === id ? submitted.current : null,
    })
    setEanConflict(conflict)
  }, [])
  const payload = () => {
    submitted.current = value.successor
    return newItemNumbers(value)
  }

  return { value, patch, reset, restore, payload, eanConflict }
}
