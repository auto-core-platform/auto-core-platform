import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import type { VehiclePurchase } from '@/api/vehicle-stock'
import { useContractDeclarations } from './use-contract-declarations'
import type { usePurchaseAutosave } from './usePurchaseAutosave'
import { useReceiveAfterSave } from './useReceiveAfterSave'

type Options<Stored> = {
  autosave: ReturnType<typeof usePurchaseAutosave>
  /** The stored purchase, whose contract card saves the seller's answers on its own. */
  purchase: VehiclePurchase | undefined
  receive: (purchaseId: string) => Promise<void>
  /** The form can be saved as it is. */
  complete: boolean
  form: object
  existing: Stored | undefined
  toForm: (existing: Stored) => object
  missingHint: string
  hasUnsaved: boolean
}

/** Leaving the purchase page and "Einbuchen": both store what the form shows before they go on. */
export function usePurchaseLeaveAndReceive<Stored>(options: Options<Stored>) {
  const { autosave, purchase, receive, complete, form, existing, toForm, missingHint, hasUnsaved } = options
  const { t } = useTranslation('vehicleStock')
  const declarations = useContractDeclarations(purchase)
  const { flush: flushPurchase } = autosave
  const { flush: flushDeclarations } = declarations
  // Both always run: the leave guard repeats `flush` until nothing is pending, so a refused purchase save must not
  // keep the declarations from being stored.
  const flush = useCallback(async () => {
    const purchaseSaved = await flushPurchase()
    const declarationsSaved = await flushDeclarations()
    return purchaseSaved && declarationsSaved
  }, [flushPurchase, flushDeclarations])
  const leaveGuard = useAutoSaveLeaveGuard({
    flush,
    hasPendingSave: () => autosave.hasPendingSave() || declarations.hasPendingSave(),
    saveFailed: autosave.saveFailed() || declarations.saveFailed(),
    isInputInvalid: () => hasUnsaved,
  })
  const receiveSaved = useReceiveAfterSave({
    flush,
    receive,
    complete,
    form,
    stored: existing ? toForm(existing) : null,
    incompleteReason: missingHint || t('purchase.saveFailed'),
  })
  const failureReason = autosave.failureReason ?? declarations.failureReason
  return { leaveGuard, receiveSaved, flush, failureReason, declarations }
}
