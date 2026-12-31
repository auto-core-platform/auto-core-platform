import type { useWorkshopOrderCancel } from '../hooks/useWorkshopOrderCancel'
import { CancelOrderDialog } from './CancelOrderDialog'

/** The cancel confirmation wired to its state, shared by the order page and the board. */
export function OrderCancelDialog({ cancel }: { cancel: ReturnType<typeof useWorkshopOrderCancel> }) {
  return (
    <CancelOrderDialog
      open={cancel.open}
      isCancelling={cancel.isCancelling}
      hasStagedParts={cancel.hasStagedParts}
      reason={cancel.reason}
      losses={cancel.losses}
      keepAppointment={cancel.keepAppointment}
      stagedParts={cancel.stagedParts}
      bins={cancel.bins}
      selectedLocations={cancel.selectedLocations}
      onReturnLocationChange={cancel.setReturnLocation}
      issued={cancel.issued}
      isLoadingPreview={cancel.isLoadingPreview}
      previewError={cancel.previewError}
      customerNotice={cancel.customerNotice}
      onOrder={cancel.onOrder}
      onClose={cancel.close}
      onConfirm={() => void cancel.confirm()}
    />
  )
}
