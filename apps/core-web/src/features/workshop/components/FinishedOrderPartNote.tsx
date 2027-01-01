import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'

/** The row of the task with its status; it is on the page while the line is. */
function showTask(taskId: string) {
  const row = document.querySelector<HTMLElement>(`[data-workshop-task-id="${CSS.escape(taskId)}"]`)
  row?.scrollIntoView({ block: 'start' })
  row?.focus({ preventScroll: true })
}

/** AUT-4827: an additional part on a finished order can only be picked once its task is open again. */
export function FinishedOrderPartNote({ orderId, taskId }: { orderId: string; taskId: string }) {
  const { t } = useTranslation('workshop')
  const { data: order } = useQuery(workshopOrderDetailQueryOptions(orderId))
  if (order?.status !== 'COMPLETED') return null
  return (
    <div className='flex flex-wrap items-center gap-x-2 gap-y-1 py-1 text-xs text-warning'>
      <p className='min-w-0'>{t('partBlockers.finishedOrderNote')}</p>
      <Button
        type='button'
        variant='outline'
        size='sm'
        className={SIDE_ACTION}
        data-action-exempt='ui-state'
        onClick={() => showTask(taskId)}
      >
        {t('partBlockers.finishedOrderLink')}
      </Button>
    </div>
  )
}
