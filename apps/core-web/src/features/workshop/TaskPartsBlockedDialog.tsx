import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { WorkshopOrder } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { PartBlockerList } from './components/PartBlockerList'
import { blockingPartLines } from './part-blockers'

export interface TaskPartsBlockedDialogProps {
  order: WorkshopOrder
  taskId: string
  onClose: () => void
}

/** A task with open parts is not checked off: names each part and its next step instead of a bare 409 toast. */
export function TaskPartsBlockedDialog({ order, taskId, onClose }: TaskPartsBlockedDialogProps) {
  const { t } = useTranslation('workshop')
  const live = useQuery({ ...workshopOrderDetailQueryOptions(order.id), initialData: order })
  const blockers = blockingPartLines({ tasks: live.data?.tasks ?? order.tasks }, taskId)
  const title = (order.tasks ?? []).find((task) => task.id === taskId)?.title ?? ''

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid='task-parts-blocked-dialog'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('partBlockers.blockedTitle')}</AlertDialogTitle>
          <AlertDialogDescription>
            {t(blockers.length > 0 ? 'partBlockers.blockedBody' : 'partBlockers.resolvedBody', { title })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {blockers.length > 0 ? <PartBlockerList orderId={order.id} taskId={taskId} lines={blockers} onNavigate={onClose} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={onClose}>{t('partBlockers.close')}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
