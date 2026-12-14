import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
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
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import type { WorkshopOrder } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { fetchWorkshopOrderEstimate, workshopEstimateKeys } from '@/api/workshop-estimates'
import { formatNumber } from '@/lib/format'
import { calculateTaskRawTotals } from '@/pages/workshop/hooks/useWorkshopCalculations'
import { unapprovedEstimate } from './estimate-approval-logic'
import { PartBlockerList } from './components/PartBlockerList'
import { blockingPartLines } from './part-blockers'

export interface FinishOrderDecision {
  notifyCustomer: boolean
}

export interface FinishOrderDialogProps {
  /** The order with the tasks as they are now, before the last one is checked off. */
  order: WorkshopOrder
  /** The task whose check-off finishes the order. */
  taskId: string
  /** Called once: with the choice on confirm, with null on cancel. */
  onDecision: (decision: FinishOrderDecision | null) => void
}

const hoursFormat = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const OPEN_LOANER_STATES = new Set(['RESERVED', 'HANDED_OVER'])

/** Announces that checking off the last open task finishes the whole order, before anything is sent. */
export function FinishOrderDialog({ order, taskId, onDecision }: FinishOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const [notifyCustomer, setNotifyCustomer] = useState(true)
  const decided = useRef(false)
  // Radix closes the dialog after a button click as well, so only the first answer counts.
  const decide = (decision: FinishOrderDecision | null) => {
    if (decided.current) return
    decided.current = true
    onDecision(decision)
  }
  // The order refreshes after an issue or cancel here, so the blockers shrink while the dialog stays open.
  const live = useQuery({ ...workshopOrderDetailQueryOptions(order.id), initialData: order })
  const blockers = blockingPartLines({ tasks: live.data?.tasks ?? order.tasks }, taskId)
  const tasks = order.tasks ?? []
  const lastTask = tasks.find((task) => task.id === taskId)
  const estimate = useQuery({
    queryKey: workshopEstimateKeys.order(order.id),
    queryFn: () => fetchWorkshopOrderEstimate(order.id),
  })
  const hoursLabel = (hours: number) => t('orderDetail.finishOrder.hours', { value: formatNumber(hours, hoursFormat) })
  const rows = tasks.map((task) => ({ id: task.id, title: task.title, hours: calculateTaskRawTotals(task).laborActualHours }))
  const total = rows.reduce((sum, row) => sum + row.hours, 0)
  const openItems = [
    OPEN_LOANER_STATES.has(order.loanerBooking?.status ?? '') && t('orderDetail.finishOrder.openLoaner'),
    unapprovedEstimate(estimate.data ?? null) &&
      t('orderDetail.finishOrder.openEstimate', { number: estimate.data?.estimate_number ?? '' }),
  ].filter((item): item is string => typeof item === 'string')

  return (
    <AlertDialog open onOpenChange={(open) => !open && decide(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orderDetail.finishOrder.title', { number: order.order_number })}</AlertDialogTitle>
          <AlertDialogDescription>{t('orderDetail.finishOrder.lastTask', { title: lastTask?.title ?? '' })}</AlertDialogDescription>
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
          {blockers.length > 0 ? (
            <section>
              <h3 className='font-medium'>{t('orderDetail.finishOrder.blockedHeading')}</h3>
              <PartBlockerList orderId={order.id} taskId={taskId} lines={blockers} onNavigate={() => decide(null)} />
            </section>
          ) : null}
          {openItems.length > 0 ? (
            <section>
              <h3 className='font-medium'>{t('orderDetail.finishOrder.openHeading')}</h3>
              <ul className='mt-1 list-disc space-y-0.5 pl-5' data-testid='finish-order-open-items'>
                {openItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </section>
          ) : null}
          <div className='flex items-center gap-1'>
            <Label className='flex min-h-11 cursor-pointer items-center gap-2'>
              <Checkbox checked={notifyCustomer} onCheckedChange={(checked) => setNotifyCustomer(checked === true)} />
              {t('orderDetail.finishOrder.notifyLabel')}
            </Label>
            <InfoHint label={t('orderDetail.finishOrder.notifyHintLabel')}>{t('orderDetail.finishOrder.notify')}</InfoHint>
          </div>
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => decide(null)}>{t('orderDetail.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            disabled={blockers.length > 0}
            aria-describedby={blockers.length > 0 ? 'finish-order-blocked-reason' : undefined}
            onClick={() => decide({ notifyCustomer })}
          >
            {t('orderDetail.finishOrder.confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
        {blockers.length > 0 ? (
          <p id='finish-order-blocked-reason' className='text-right text-sm text-warning' data-testid='finish-order-blocked-reason'>
            {t('orderDetail.finishOrder.blockedReason')}
          </p>
        ) : null}
      </AlertDialogContent>
    </AlertDialog>
  )
}
