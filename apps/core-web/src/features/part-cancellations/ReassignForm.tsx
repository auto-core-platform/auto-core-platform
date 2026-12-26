import { toast } from 'sonner'
import { useCancellationDraft, useDecidePartCancellation, type PartCancellation } from '@/api/part-cancellations'
import { Skeleton } from '@/components/ui/skeleton'
import { getErrorMessage } from '@/lib/error-utils'
import { createPartCancellationReassignAction } from '@/features/actions/part-cancellation-actions'
import { CancellationButton } from './CancellationButton'
import { useCancellationTexts } from './use-cancellation-texts'

function WaitingJob({ entry, job, onDone }: {
  entry: PartCancellation
  job: { workshopTaskLineItemId: string; orderNumber: string }
  onDone: () => void
}) {
  const { t } = useCancellationTexts()
  const decide = useDecidePartCancellation()
  const assign = () =>
    decide.mutate(
      { id: entry.purchaseOrderItemId, decision: 'REASSIGN', workshopTaskLineItemId: job.workshopTaskLineItemId },
      {
        onSuccess: onDone,
        onError: (error) => toast.error(getErrorMessage(error, t('partCancellation.saveFailed'))),
      },
    )
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <span className="font-medium">{job.orderNumber}</span>
      <CancellationButton
        createAction={createPartCancellationReassignAction}
        subject={{ id: job.workshopTaskLineItemId, name: job.orderNumber }}
        enabled={!decide.isPending}
        onRun={assign}
      />
    </li>
  )
}

/** Jobs that wait for exactly this part and quantity. */
export function ReassignForm({ entry, onDone }: { entry: PartCancellation; onDone: () => void }) {
  const { t } = useCancellationTexts()
  const draft = useCancellationDraft(entry.purchaseOrderItemId, 'de')
  if (draft.isError) return <p role="alert" className="text-sm text-destructive">{t('partCancellation.loadFailed')}</p>
  if (!draft.data) return <Skeleton className="h-24 w-full" />
  if (draft.data.waitingJobs.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('partCancellation.noWaitingJob')}</p>
  }
  return (
    <ul className="divide-y">
      {draft.data.waitingJobs.map((job) => (
        <WaitingJob key={job.workshopTaskLineItemId} entry={entry} job={job} onDone={onDone} />
      ))}
    </ul>
  )
}
