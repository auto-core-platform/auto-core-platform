import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import { PurchaseLeaveDialog } from './use-purchase-leave-guard'
import type { VehicleSaleDraft } from './useVehicleSaleAutosave'

/** Saves a waiting sale change before the page is left, and asks when it cannot be saved. */
export function VehicleSaleLeaveGuard({ draft, locked }: { draft: VehicleSaleDraft; locked: boolean }) {
  const guard = useAutoSaveLeaveGuard({
    flush: draft.flush,
    hasPendingSave: draft.hasPendingSave,
    saveFailed: draft.saveFailed(),
    isInputInvalid: () => !locked && draft.hasUnsavableEdit(),
  })
  return (
    <PurchaseLeaveDialog
      open={guard.dialogOpen}
      reason={draft.failureReason}
      onCancel={guard.cancel}
      onDiscard={guard.discard}
    />
  )
}
