import { useTranslation } from 'react-i18next'
import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import type { usePurchaseAutosave } from './usePurchaseAutosave'
import { useReceiveAfterSave } from './useReceiveAfterSave'

type Options<Stored> = {
  autosave: ReturnType<typeof usePurchaseAutosave>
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
  const { autosave, receive, complete, form, existing, toForm, missingHint, hasUnsaved } = options
  const { t } = useTranslation('vehicleStock')
  const leaveGuard = useAutoSaveLeaveGuard({
    flush: autosave.flush,
    hasPendingSave: autosave.hasPendingSave,
    saveFailed: autosave.saveFailed(),
    isInputInvalid: () => hasUnsaved,
  })
  const receiveSaved = useReceiveAfterSave({
    flush: autosave.flush,
    receive,
    complete,
    form,
    stored: existing ? toForm(existing) : null,
    incompleteReason: missingHint || t('purchase.saveFailed'),
  })
  return { leaveGuard, receiveSaved }
}
