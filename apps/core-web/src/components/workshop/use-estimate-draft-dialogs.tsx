import { useState } from 'react'

import { CopyEstimateDialog } from '@/components/workshop/CopyEstimateDialog'
import { DiscardEstimateDialog, type EstimateDialogTarget } from '@/components/workshop/DiscardEstimateDialog'

/** Dialogs of "Entwurf verwerfen" and "Für anderes Fahrzeug kopieren", shared by the list and the order card. */
export function useEstimateDraftDialogs() {
  const [discarding, setDiscarding] = useState<EstimateDialogTarget | null>(null)
  const [copying, setCopying] = useState<EstimateDialogTarget | null>(null)
  const dialogs = (
    <>
      {discarding ? <DiscardEstimateDialog target={discarding} onClose={() => setDiscarding(null)} /> : null}
      {copying ? <CopyEstimateDialog target={copying} onClose={() => setCopying(null)} /> : null}
    </>
  )
  return { openDiscard: setDiscarding, openCopy: setCopying, dialogs }
}
