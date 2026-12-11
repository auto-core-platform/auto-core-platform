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
import { fetchWorkshopOrderEstimate, workshopEstimateKeys } from '@/api/workshop-estimates'
import { formatNumber } from '@/lib/format'
import { hasOpenLoanerAtClosing } from '@/pages/workshop/components/OrderOpenLoanerNotice'
import { calculateTaskRawTotals } from '@/pages/workshop/hooks/useWorkshopCalculations'
import { unapprovedEstimate } from './estimate-approval-logic'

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
const OPEN_PART_STATES = new Set(['REQUESTED', 'PENDING_PICK'])

/** Parts of the order that are requested but not picked yet. */
export function countOpenParts(order: Pick<WorkshopOrder, 'tasks'>): number {
  return (order.tasks ?? []).flatMap((task) => task.lineItems ?? []).filter(
    (line) => line.type === 'PART' && OPEN_PART_STATES.has(line.partExecutionStatus ?? ''),
  ).length
}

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
  const tasks = order.tasks ?? []
  const lastTask = tasks.find((task) => task.id === taskId)
  const estimate = useQuery({
    queryKey: workshopEstimateKeys.order(order.id),
    queryFn: () => fetchWorkshopOrderEstimate(order.id),
  })
  const hoursLabel = (hours: number) => t('orderDetail.finishOrder.hours', { value: formatNumber(hours, hoursFormat) })
  const rows = tasks.map((task) => ({ id: task.id, title: task.title, hours: calculateTaskRawTotals(task).laborActualHours }))
  const total = rows.reduce((sum, row) => sum + row.hours, 0)
  // The order is not completed yet, so the loaner check looks at the state it will have once finished.
  const openItems = [
    hasOpenLoanerAtClosing({ status: 'COMPLETED', loanerBooking: order.loanerBooking }) && t('orderDetail.finishOrder.openLoaner'),
    unapprovedEstimate(estimate.data ?? null) &&
      t('orderDetail.finishOrder.openEstimate', { number: estimate.data?.estimate_number ?? '' }),
    countOpenParts(order) > 0 && t('orderDetail.finishOrder.openParts', { count: countOpenParts(order) }),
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
          <section>
            <h3 className='font-medium'>{t('orderDetail.finishOrder.openHeading')}</h3>
            {openItems.length > 0 ? (
              <ul className='mt-1 list-disc space-y-0.5 pl-5' data-testid='finish-order-open-items'>
                {openItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </section>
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
          <AlertDialogAction onClick={() => decide({ notifyCustomer })}>{t('orderDetail.finishOrder.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
