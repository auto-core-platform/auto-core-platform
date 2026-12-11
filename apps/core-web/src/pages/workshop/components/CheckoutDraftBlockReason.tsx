import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { DraftBlockReason } from '../hooks/useWorkshopCheckout.logic'

/** AUT-2029: visible reason (also on touch) why the draft invoice cannot be created yet. */
export function CheckoutDraftBlockReason({
  reason,
  onOpenTask,
}: {
  reason: DraftBlockReason | null | undefined
  onOpenTask: (taskId: string) => void
}) {
  const { t } = useTranslation('workshop')
  if (!reason) return null
  if (reason.kind === 'notCompleted') {
    return (
      <p role='status' data-testid='checkout-draft-block-reason' className='text-sm text-muted-foreground'>
        {t('checkoutSummary.draftBlockedNotCompleted')}
      </p>
    )
  }
  return (
    <div data-testid='checkout-draft-block-reason' className='space-y-2 rounded-lg border bg-muted/40 p-3'>
      <p role='status' className='text-sm font-medium'>
        {t('checkoutSummary.draftBlockedOpenTasks', { count: reason.tasks.length })}
      </p>
      <ul className='space-y-1'>
        {reason.tasks.map((task) => (
          <li key={task.id} className='flex flex-wrap items-center justify-between gap-2 text-sm'>
            <span>{task.title}</span>
            <Button
              type='button'
              variant='outline'
              size='sm'
              className='max-md:min-h-11'
              aria-label={t('checkoutSummary.openTaskLabel', { task: task.title })}
              onClick={() => onOpenTask(task.id)}
            >
              {t('checkoutSummary.openTask')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
