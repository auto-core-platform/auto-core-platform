import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import type { WorkshopOrder, WorkshopTask } from '@/api/types'
import { formatNumber } from '@/lib/format'
import { hasOpenLoanerAtClosing } from './OrderOpenLoanerNotice'

interface FinishOrderDialogProps {
  order: WorkshopOrder
  /** The task whose check-off would complete the order; null while the dialog is closed. */
  task: WorkshopTask | null
  tasks: WorkshopTask[]
  taskTotals: ReadonlyMap<string, { laborActualHours: number }>
  onCancel: () => void
  onConfirm: () => void
}

const hoursFormat = { minimumFractionDigits: 2, maximumFractionDigits: 2 }

/** Announces that checking off the last open task finishes the whole order, before anything is sent. */
export function FinishOrderDialog({ order, task, tasks, taskTotals, onCancel, onConfirm }: FinishOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const hoursLabel = (hours: number) => t('orderDetail.finishOrder.hours', { value: formatNumber(hours, hoursFormat) })
  const rows = tasks.map((entry) => ({ id: entry.id, title: entry.title, hours: taskTotals.get(entry.id)?.laborActualHours ?? 0 }))
  const total = rows.reduce((sum, row) => sum + row.hours, 0)
  // The order is not completed yet, so the loaner check looks at the state it will have once finished.
  const loanerOpen = hasOpenLoanerAtClosing({ status: 'COMPLETED', loanerBooking: order.loanerBooking })

  return (
    <AlertDialog open={task !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orderDetail.finishOrder.title', { number: order.order_number })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t('orderDetail.finishOrder.description', { title: task?.title ?? '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className='space-y-3 text-sm' data-testid='finish-order-summary'>
          <section>
            <h3 className='font-medium'>{t('orderDetail.finishOrder.timeHeading')}</h3>
            <ul className='mt-1 space-y-0.5'>
              {rows.map((row) => (
                <li key={row.id} className='flex justify-between gap-3'>
                  <span className='min-w-0 truncate'>{row.title}</span>
                  <span className='shrink-0 tabular-nums'>{hoursLabel(row.hours)}</span>
                </li>
              ))}
              <li className='flex justify-between gap-3 border-t pt-0.5 font-medium'>
                <span>{t('orderDetail.finishOrder.timeTotal')}</span>
                <span className='tabular-nums'>{hoursLabel(total)}</span>
              </li>
            </ul>
            {total === 0 && <p className='mt-1 text-warning'>{t('orderDetail.finishOrder.noTime')}</p>}
          </section>
          <section>
            <h3 className='font-medium'>{t('orderDetail.finishOrder.openHeading')}</h3>
            <p className='mt-1'>
              {loanerOpen ? t('orderDetail.finishOrder.openLoaner') : t('orderDetail.finishOrder.noOpen')}
            </p>
          </section>
          <p className='text-muted-foreground'>{t('orderDetail.finishOrder.notify')}</p>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('orderDetail.cancel')}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>{t('orderDetail.finishOrder.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
