import { useState } from 'react'
import type { PartCancellation } from '@/api/part-cancellations'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { createPartCancellationLineAction } from '@/features/actions/part-cancellation-actions'
import { CancellationButton } from './CancellationButton'
import { RequestCancellationForm } from './RequestCancellationDialog'
import { useCancellationTexts } from './use-cancellation-texts'

/** AUT-3293: cancels one sent order line with a reason; the supplier's answer is recorded in the cancellations card. */
export function CancelLineButton({ entry }: { entry: PartCancellation }) {
  const { t } = useCancellationTexts()
  const [open, setOpen] = useState(false)
  return (
    <>
      <CancellationButton
        subject={{ id: entry.purchaseOrderItemId, name: entry.partName }}
        createAction={createPartCancellationLineAction}
        variant="outline"
        onRun={() => setOpen(true)}
      />
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{t('partCancellation.lineCancel')}</DialogTitle>
          </DialogHeader>
          <RequestCancellationForm entry={entry} askReason onDone={() => setOpen(false)} />
        </DialogContent>
      </Dialog>
    </>
  )
}
