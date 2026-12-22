import { useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import type { VehicleSaleTradeInHandle } from '@/components/vehicle-stock/VehicleSaleTradeInSection'
import { getErrorMessage } from '@/lib/error-utils'
import { PurchaseLeaveDialog } from './use-purchase-leave-guard'
import type { VehicleSaleDraft } from './useVehicleSaleAutosave'

/** The trade-in section's open edit: what is unsaved, saving it, and why that failed. */
function useTradeInLeave(tradeInRef: RefObject<VehicleSaleTradeInHandle | null>) {
  const { t } = useTranslation('vehicleStock')
  const [reason, setReason] = useState<string | null>(null)
  const unsaved = () => tradeInRef.current?.unsaved() ?? { pending: false, failed: false, unsavable: false }
  const flush = async () => {
    const { pending, failed, unsavable } = unsaved()
    setReason(null)
    if (!pending && !failed && !unsavable) return true
    try {
      await tradeInRef.current?.flush()
      return true
    } catch (error) {
      // An incomplete entry is explained at its field; the refusal of a sent one comes from the server.
      const fallback = t('sale.tradeIn.saveFailed')
      setReason(unsavable ? fallback : getErrorMessage(error, fallback))
      return false
    }
  }
  return { reason, unsaved, flush }
}

/** Saves a waiting sale or trade-in change before the page is left, and asks when it cannot be saved. */
export function VehicleSaleLeaveGuard({
  draft,
  tradeInRef,
  locked,
}: {
  draft: VehicleSaleDraft
  tradeInRef: RefObject<VehicleSaleTradeInHandle | null>
  locked: boolean
}) {
  const tradeIn = useTradeInLeave(tradeInRef)
  const guard = useAutoSaveLeaveGuard({
    // Both run even if the first fails, so that neither is left pending. The sale goes first: its price limits the trade-in.
    flush: async () => {
      const saleSaved = await draft.flush()
      const tradeInSaved = await tradeIn.flush()
      return saleSaved && tradeInSaved
    },
    hasPendingSave: () => draft.hasPendingSave() || tradeIn.unsaved().pending,
    saveFailed: draft.saveFailed(),
    isInputInvalid: () => {
      const { failed, unsavable } = tradeIn.unsaved()
      return failed || unsavable || (!locked && draft.hasUnsavableEdit())
    },
  })
  return (
    <PurchaseLeaveDialog
      open={guard.dialogOpen}
      reason={draft.failureReason ?? tradeIn.reason}
      onCancel={guard.cancel}
      onDiscard={guard.discard}
    />
  )
}
