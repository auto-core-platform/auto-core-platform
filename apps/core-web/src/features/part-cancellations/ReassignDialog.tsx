import { useState } from 'react'
import { toast } from 'sonner'
import { useDecidePartCancellation, type PartCancellationEntry } from '@/api/part-cancellations'
import { usePartsShortages } from '@/api/parts-requisitions'
import type { PartsShortage } from '@/api/types'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { RunActionButton } from '@/features/actions/RunActionButton'
import { getErrorMessage } from '@/lib/error-utils'
import { usePartCancelTexts } from './use-part-cancel-texts'

/** Jobs that miss this article and can take the whole open quantity. */
export function waitingJobs(entry: PartCancellationEntry, shortages: readonly PartsShortage[]): PartsShortage[] {
  return shortages.filter(
    (shortage) =>
      shortage.catalogItemId === entry.catalogItemId && Number(shortage.shortageQuantity) >= Number(entry.quantity),
  )
}

function ReassignForm({ entry, itemId, onDone }: { entry: PartCancellationEntry; itemId: string; onDone: () => void }) {
  const { t, actions } = usePartCancelTexts()
  const shortages = usePartsShortages()
  const decide = useDecidePartCancellation()
  const [lineId, setLineId] = useState('')
  const jobs = waitingJobs(entry, shortages.data ?? [])
  const reason = lineId ? null : t('partCancel.chooseJob')

  if (shortages.isError) return <p role="alert" className="text-sm text-destructive">{t('partCancel.loadFailed')}</p>
  if (shortages.data && jobs.length === 0) return <p className="text-sm text-muted-foreground">{t('partCancel.noWaitingJob')}</p>

  const submit = () => {
    decide.mutate(
      { id: itemId, decision: 'REASSIGN', workshopTaskLineItemId: lineId },
      {
        onSuccess: () => {
          toast.success(t('partCancel.reassigned'))
          onDone()
        },
        onError: (error) => toast.error(getErrorMessage(error, t('partCancel.saveFailed'))),
      },
    )
  }

  return (
    <div className="space-y-3">
      <ToggleGroup
        type="single"
        variant="outline"
        value={lineId}
        onValueChange={setLineId}
        aria-label={t('partCancel.chooseJob')}
        className="flex-col items-stretch"
      >
        {jobs.map((job) => (
          <ToggleGroupItem key={job.workshopTaskLineItemId} value={job.workshopTaskLineItemId} className="min-h-11 justify-start">
            {job.workshopOrderNumber}
            {job.plate ? ` · ${job.plate}` : ''}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <DialogFooter>
        <div className="flex flex-col items-stretch gap-1 sm:items-end">
          <RunActionButton
            action={actions.reassign}
            variant="default"
            enabled={!reason && !decide.isPending}
            aria-describedby={disabledReasonDescribedBy('part-cancel-reassign-reason', reason)}
            onRun={submit}
          />
          <DisabledReason id="part-cancel-reassign-reason" reason={reason} />
        </div>
      </DialogFooter>
    </div>
  )
}

export function ReassignDialog({ entry, onClose }: { entry: PartCancellationEntry | null; onClose: () => void }) {
  const { t } = usePartCancelTexts()
  if (!entry?.purchaseOrderItemId) return null
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t('partCancel.reassignTitle')}</DialogTitle>
        </DialogHeader>
        <p className="break-words text-sm">{entry.quantity} × {entry.partLabel}</p>
        <ReassignForm entry={entry} itemId={entry.purchaseOrderItemId} onDone={onClose} />
      </DialogContent>
    </Dialog>
  )
}
