import { useTranslation } from 'react-i18next'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { sanitizeActionIdSegment } from '@/features/actions/work-order-row-actions'
import { WorkOrderDetailActionButton, type WorkOrderDetailActionBinding } from './WorkOrderDetailActionButton'
import type { DraftBlockReason } from '../hooks/useWorkshopCheckout.logic'

/** AUT-2029/AUT-4051: visible reason (also on touch) why the draft cannot be created or issued yet. */
export function CheckoutDraftBlockReason({
  reason,
  onOpenTask,
  actionBinding,
}: {
  reason: DraftBlockReason | null | undefined
  onOpenTask: (taskId: string) => void
  actionBinding: WorkOrderDetailActionBinding
}) {
  const { t } = useTranslation('workshop')
  // AUT-4066: the order without lines says so directly under the button.
  if (!reason || reason.kind === 'noLines') return null
  if (reason.kind === 'notCompleted') {
    return (
      <p role='status' data-testid='checkout-draft-block-reason' className='text-sm text-muted-foreground'>
        {t(reason.step === 'issue' ? 'checkoutSummary.issueBlockedNotCompleted' : 'checkoutSummary.draftBlockedNotCompleted')}
      </p>
    )
  }
  return (
    <div data-testid='checkout-draft-block-reason' className='space-y-2 rounded-lg border bg-muted/40 p-3'>
      <p role='status' className='text-sm font-medium'>
        {t(reason.step === 'issue' ? 'checkoutSummary.issueBlockedOpenTasks' : 'checkoutSummary.draftBlockedOpenTasks', {
          count: reason.tasks.length,
        })}
      </p>
      <ul className='space-y-1'>
        {reason.tasks.map((task) => (
          <li key={task.id} className='flex flex-wrap items-center justify-between gap-2 text-sm'>
            <span>{task.title}</span>
            <WorkOrderDetailActionButton
              binding={actionBinding}
              actionId={`${ENTITY_ACTION_IDS.workOrderReopenTask}.${sanitizeActionIdSegment(task.id)}`}
              page={{ reopenTask: onOpenTask }}
              variant='outline'
              size='sm'
              showIcon={false}
              label={t('checkoutSummary.openTask')}
              aria-label={t('checkoutSummary.openTaskLabel', { task: task.title })}
              className='max-md:min-h-11'
            />
          </li>
        ))}
      </ul>
    </div>
  )
}
