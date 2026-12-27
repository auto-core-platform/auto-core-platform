import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useReloadInventoryItem, useUpdateInventoryItem } from '@/api/inventory'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { trimInventoryTextFields } from './blank-field-errors'
import { changedItemNumbers, eanConflictOf, type EanConflict } from './item-numbers'
import { readCoreCharge } from './CorePartFields'
import { changedStockLevel, parseStockLevel } from './stock-level'
import type { useEditItemForm } from './useEditItemForm'

/** Saves the edit against its revision; a refused one reloads the item into the form (AUT-4435). */
export function useSaveItemEdit(
  itemId: string,
  { base, values, revision, rebase }: ReturnType<typeof useEditItemForm>,
  prices: { cost: number | null; retail: number | null },
  onSaved: () => void,
) {
  const { t } = useTranslation('inventory')
  const updateMutation = useUpdateInventoryItem(itemId)
  const reloadItem = useReloadInventoryItem(itemId)
  const [reloading, setReloading] = React.useState(false)
  const [errors, setErrors] = React.useState<{ sku?: boolean; name?: boolean }>({})
  const [eanConflict, setEanConflict] = React.useState<EanConflict | null>(null)
  const showFailure = (error: unknown) => toast.error(getErrorMessage(error, t('dialogs.editItem.failed')))
  const mounted = React.useRef(true)
  React.useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const handleFailure = async (error: unknown) => {
    // A taken EAN is told at its field, with a link to the article that holds it.
    const conflict = eanConflictOf(error)
    if (conflict && mounted.current) {
      setEanConflict(conflict)
      return
    }
    // A dialog closed while saving has no place for the notice: the refusal still has to be told.
    if (getErrorCode(error) !== 'CATALOG_ITEM_CHANGED' || !mounted.current) {
      showFailure(error)
      return
    }
    setReloading(true)
    try {
      rebase(await reloadItem())
    } catch (reloadError: unknown) {
      showFailure(reloadError)
    } finally {
      setReloading(false)
    }
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const { sku, name, errors: nextErrors } = trimInventoryTextFields(values)
    setErrors(nextErrors)
    if (nextErrors.sku || nextErrors.name || prices.cost === null || prices.retail === null) return
    if (!parseStockLevel(values, values.unit).valid) return

    try {
      await updateMutation.mutateAsync({
        sku,
        name,
        cost_price: prices.cost,
        retail_price: prices.retail,
        brandId: values.brandId,
        revision,
        ...(values.exchangePart === base.exchangePart ? {} : { is_exchange_part: values.exchangePart }),
        ...(values.coreCharge === base.coreCharge ? {} : { core_charge_net: readCoreCharge(values.coreCharge) }),
        ...(values.starterBattery === base.starterBattery ? {} : { is_starter_battery: values.starterBattery }),
        // Only a changed unit is sent: a stored unit outside the list must not be rewritten by an unrelated edit.
        ...(values.unit === base.unit ? {} : { unit: values.unit }),
        ...(values.revenueGroupId === base.revenueGroupId ? {} : { revenue_group_id: values.revenueGroupId }),
        ...changedItemNumbers(base, values),
        ...changedStockLevel(base, values),
      })
      toast.success(t('dialogs.editItem.success'))
      onSaved()
    } catch (error: unknown) {
      await handleFailure(error)
    }
  }

  return { errors, eanConflict, pending: updateMutation.isPending || reloading, handleSubmit }
}
