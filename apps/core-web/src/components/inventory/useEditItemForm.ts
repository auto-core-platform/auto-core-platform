import * as React from 'react'
import type { InventoryItemDetail } from '@/api/inventory'
import { editItemValues, rebaseEditItemValues, type EditItemField, type EditItemValues } from './edit-item-values'

type Conflict = { current: InventoryItemDetail; overwrites: EditItemField[] }

/**
 * Form state of the item edit. It is taken once when the dialog opens: a background refetch must not move the
 * revision forward under the typed values (AUT-4435). Only `rebase`, after a refused save, takes newer data.
 */
export function useEditItemForm(item: InventoryItemDetail) {
  const [state, setState] = React.useState(() => ({
    base: editItemValues(item),
    values: editItemValues(item),
    revision: item.revision,
    conflict: null as Conflict | null,
  }))

  const set = <F extends EditItemField>(field: F, value: EditItemValues[F]) =>
    setState((previous) => ({ ...previous, values: { ...previous.values, [field]: value } }))

  const patch = (values: Partial<EditItemValues>) =>
    setState((previous) => ({ ...previous, values: { ...previous.values, ...values } }))

  const rebase = (current: InventoryItemDetail) =>
    setState((previous) => {
      const base = editItemValues(current)
      const { values, overwrites } = rebaseEditItemValues(previous.base, previous.values, base)
      return { base, values, revision: current.revision, conflict: { current, overwrites } }
    })

  return { ...state, set, patch, rebase }
}
