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
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useFocusOnMount } from '@/hooks/use-focus-on-mount'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { WorkshopOrder } from '@/api/types'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import { fetchWorkshopOrderEstimate, workshopEstimateKeys } from '@/api/workshop-estimates'
import { formatNumber } from '@/lib/format'
import { useNow } from '@/hooks/use-now'
import { actualHoursNow, billedHours, isClockRunning } from './clocked-time'
import { approvalLimitAmounts } from './approval-limit'
import { unapprovedEstimate } from './estimate-approval-logic'
import { PartBlockerList } from './components/PartBlockerList'
import { OpenFindingsHint } from './OpenFindingsHint'
import { SafetyAnswerFields } from './safety-defect/SafetyAnswerFields'
import { SafetyDefectList } from './safety-defect/SafetyDefectList'
import {
  EMPTY_SAFETY_ANSWER,
  safetyAnswerGap,
  toSafetyAnswer,
  type SafetyAnswerDraft,
  type SafetyDefect,
  type SafetyDefectAnswer,
} from './safety-defect/safety-answer'
import { blockingPartLines, type PartBlockerLine } from './part-blockers'

export interface FinishOrderDecision {
  /** True only when the advisor ticked "Kunde benachrichtigen" (AUT-2624); never pre-selected. */
  notifyCustomer: boolean
  /** The reason typed inline when the estimate (KVA) is not approved; the server accepts the finish with it. */
  estimateOverrideReason?: string
  /** AUT-3197: answer to "Kunde informiert?", only for an order with open safety defects. */
  safetyDefectAnswer?: SafetyDefectAnswer
}

export interface FinishOrderDialogProps {
  /** The order with the tasks as they are now, before the last one is checked off. */
  order: WorkshopOrder
  /** The task whose check-off finishes the order. */
  taskId: string
  /** All tasks still open, when they are set to done together ("Fertigmelden"); else only `taskId`. */
  openTaskIds?: string[]
  /** Called once: with the choice on confirm, with null on cancel. */
  onDecision: (decision: FinishOrderDecision | null) => void
}

const hoursFormat = { minimumFractionDigits: 2, maximumFractionDigits: 2 }
const OPEN_LOANER_STATES = new Set(['RESERVED', 'HANDED_OVER'])

type TaskBlockers = { taskId: string; lines: PartBlockerLine[] }

function FinishBlockersSection({ orderId, blockers, onNavigate }: { orderId: string; blockers: TaskBlockers[]; onNavigate: () => void }) {
  const { t } = useTranslation('workshop')
  if (blockers.length === 0) return null
  return (
    <section>
      <h3 className='font-medium'>{t('orderDetail.finishOrder.blockedHeading')}</h3>
      {blockers.map(({ taskId, lines }) => (
        <PartBlockerList key={taskId} orderId={orderId} taskId={taskId} lines={lines} onNavigate={onNavigate} />
      ))}
    </section>
  )
}

function FinishConfirmButton({ disabledReasonId, onConfirm }: { disabledReasonId: string | null; onConfirm: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <AlertDialogAction
      disabled={disabledReasonId !== null}
      aria-describedby={disabledReasonId ?? undefined}
      onClick={onConfirm}
    >
      {t('orderDetail.finishOrder.confirm')}
    </AlertDialogAction>
  )
}

function FinishBlockedReason() {
  const { t } = useTranslation('workshop')
  return (
    <p id='finish-order-blocked-reason' className='text-right text-sm text-warning' data-testid='finish-order-blocked-reason'>
      {t('orderDetail.finishOrder.blockedReason')}
    </p>
  )
}

/** The KVA reason, inline in the one finish dialog (AUT-2624). Takes the focus when it appears. */
function FinishReasonField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  const focusRef = useFocusOnMount<HTMLInputElement>()
  return (
    <div className='space-y-1'>
      <Label htmlFor='finish-order-reason' className={REQUIRED_LABEL_CLASS}>
        {t('estimateGate.reasonLabel')}
      </Label>
      <Input
        id='finish-order-reason'
        value={value}
        maxLength={500}
        ref={focusRef}
        data-dialog-autofocus
        aria-required='true'
        placeholder={t('estimateGate.reasonPlaceholder')}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

/** "Kunde benachrichtigen": never pre-ticked, only possible with a confirmed address, which stays visible. */
function NotifyCustomerRow({ order, checked, onChange }: { order: WorkshopOrder; checked: boolean; onChange: (checked: boolean) => void }) {
  const { t } = useTranslation('workshop')
  const email = order.customer?.email?.trim() ?? ''
  const confirmed = email !== '' && order.customer?.contact_email_ok === true
  return (
    <div className='flex items-center gap-1'>
      <Label className='flex min-h-11 min-w-0 cursor-pointer items-center gap-2'>
        <Checkbox checked={confirmed && checked} disabled={!confirmed} onCheckedChange={(next) => onChange(next === true)} />
        <span className='min-w-0'>
          {t('orderDetail.finishOrder.notifyLabel')}
          <span className='block truncate text-xs text-muted-foreground' data-testid='finish-order-notify-address'>
            {confirmed
              ? t('orderDetail.finishOrder.notifyAddress', { email })
              : email === ''
                ? t('orderDetail.finishOrder.notifyNoAddress')
                : t('orderDetail.finishOrder.notifyUnconfirmed', { email })}
          </span>
        </span>
      </Label>
      <InfoHint label={t('orderDetail.finishOrder.notifyHintLabel')}>{t('orderDetail.finishOrder.notify')}</InfoHint>
    </div>
  )
}

/** No billable position at all: the advisor is told, finishing stays possible (warranty, goodwill). */
function hasNoBillableItems(order: WorkshopOrder): boolean {
  return !(order.tasks ?? []).some((task) =>
    (task.lineItems ?? []).some((line) => (line.qty ?? 0) * (line.unitPrice ?? 0) > 0),
  )
}

/** Why the confirm button is locked, as the id of the visible line under it; null when it is enabled. */
function confirmDisabledReasonId(partsBlocked: boolean, reasonMissing: boolean, safetyGap: string | null): string | null {
  if (partsBlocked) return 'finish-order-blocked-reason'
  if (reasonMissing) return 'finish-order-reason-required'
  return safetyGap ? 'finish-order-safety-required' : null
}

/** The order refreshes after an issue or cancel in the dialog, so the blockers shrink while it stays open. */
function useLiveOrder(order: WorkshopOrder, taskIds: string[]) {
  const live = useQuery({ ...workshopOrderDetailQueryOptions(order.id), initialData: order })
  return {
    blockers: taskIds
      .map((taskId) => ({ taskId, lines: blockingPartLines({ tasks: live.data?.tasks ?? order.tasks }, taskId) }))
      .filter(({ lines }) => lines.length > 0),
    approvalLimit: (live.data ?? order).approvalLimitCheck ?? null,
    safetyDefects: (live.data ?? order).openSafetyDefects ?? [],
  }
}

function FinishTimeSection({ tasks }: { tasks: WorkshopOrder['tasks'] }) {
  const { t } = useTranslation('workshop')
  const hoursLabel = (hours: number) => t('orderDetail.finishOrder.hours', { value: formatNumber(hours, hoursFormat) })
  const now = useNow((tasks ?? []).some(isClockRunning))
  const rows = (tasks ?? []).map((task) => ({
    id: task.id,
    title: task.title,
    hours: actualHoursNow(task, now),
    billed: billedHours(task),
    running: isClockRunning(task),
  }))
  const total = rows.reduce((sum, row) => sum + row.hours, 0)
  return (
    <section>
      <h3 className='font-medium'>{t('orderDetail.finishOrder.timeHeading')}</h3>
      <ul className='mt-1 space-y-0.5'>
        {rows.map((row) => (
          <li key={row.id} className='flex justify-between gap-3'>
            <span className='min-w-0 truncate'>{row.title}</span>
            <span className='shrink-0 text-right tabular-nums'>
              {hoursLabel(row.hours)}
              {row.running ? <span className='text-warning'> · {t('orderDetail.finishOrder.running')}</span> : null}
              <span className='block text-xs text-muted-foreground'>{t('orderDetail.finishOrder.billed', { value: formatNumber(row.billed, hoursFormat) })}</span>
            </span>
          </li>
        ))}
        <li className='flex justify-between gap-3 border-t pt-0.5 font-medium'>
          <span>{t('orderDetail.finishOrder.timeTotal')}</span>
          <span className='tabular-nums'>{hoursLabel(total)}</span>
        </li>
      </ul>
      {total === 0 && <p className='mt-1 text-warning'>{t('orderDetail.finishOrder.noTime')}</p>}
    </section>
  )
}

function FinishOpenItems({ items }: { items: string[] }) {
  const { t } = useTranslation('workshop')
  if (items.length === 0) return null
  return (
    <section>
      <h3 className='font-medium'>{t('orderDetail.finishOrder.openHeading')}</h3>
      <ul className='mt-1 list-disc space-y-0.5 pl-5' data-testid='finish-order-open-items'>
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </section>
  )
}

/** What is still open on the order (loaner, KVA, approval limit, nothing billable) and whether the KVA asks for a reason. */
function useFinishOpenItems(order: WorkshopOrder, approvalLimit: WorkshopOrder['approvalLimitCheck']) {
  const { t } = useTranslation('workshop')
  const estimate = useQuery({
    queryKey: workshopEstimateKeys.order(order.id),
    queryFn: () => fetchWorkshopOrderEstimate(order.id),
  })
  // AUT-3894: within the intake limit, an estimate that was never sent needs no reason.
  const estimateOpen = !approvalLimit?.covers_approval && unapprovedEstimate(estimate.data ?? null) !== null
  const items = [
    OPEN_LOANER_STATES.has(order.loanerBooking?.status ?? '') && t('orderDetail.finishOrder.openLoaner'),
    estimateOpen && t('orderDetail.finishOrder.openEstimate', { number: estimate.data?.estimate_number ?? '' }),
    approvalLimit?.exceeded && t('approvalLimitCheck.finish', approvalLimitAmounts(approvalLimit)),
    hasNoBillableItems(order) && t('orderDetail.finishOrder.noBillable'),
  ].filter((item): item is string => typeof item === 'string')
  return { estimateOpen, items }
}

/** "Kunde informiert?" of an order with open safety defects; nothing to ask without them. */
function useSafetyAnswer(defects: SafetyDefect[], tasks: WorkshopOrder['tasks']) {
  const [draft, setDraft] = useState(EMPTY_SAFETY_ANSWER)
  if (defects.length === 0) return { gap: null, answer: undefined, section: null }
  return {
    gap: safetyAnswerGap(draft),
    answer: toSafetyAnswer(draft),
    section: <FinishSafetySection defects={defects} tasks={tasks} draft={draft} onChange={setDraft} />,
  }
}

function FinishSafetySection({
  defects,
  tasks,
  draft,
  onChange,
}: {
  defects: SafetyDefect[]
  tasks: WorkshopOrder['tasks']
  draft: SafetyAnswerDraft
  onChange: (draft: SafetyAnswerDraft) => void
}) {
  const { t } = useTranslation('workshop')
  return (
    <section data-testid='finish-order-safety'>
      <h3 className='font-medium text-destructive'>{t('safetyDefect.title', { count: defects.length })}</h3>
      <SafetyDefectList defects={defects} tasks={tasks} />
      <SafetyAnswerFields value={draft} onChange={onChange} />
    </section>
  )
}

/** The one visible line under the locked confirm button; `reasonId` comes from `confirmDisabledReasonId`. */
function FinishDisabledReason({ reasonId, safetyGap }: { reasonId: string | null; safetyGap: 'choice' | 'name' | null }) {
  const { t } = useTranslation('workshop')
  if (!reasonId) return null
  if (reasonId === 'finish-order-blocked-reason') return <FinishBlockedReason />
  const safetyReason = safetyGap === 'choice' ? t('safetyDefect.choiceRequired') : t('safetyDefect.nameRequired')
  const reason = reasonId === 'finish-order-reason-required' ? t('orderDetail.finishOrder.reasonRequired') : safetyReason
  return <DisabledReason id={reasonId} reason={reason} className='text-right' />
}

/** Announces that checking off the last open task finishes the whole order, before anything is sent. */
export function FinishOrderDialog({ order, taskId, openTaskIds = [taskId], onDecision }: FinishOrderDialogProps) {
  const { t } = useTranslation('workshop')
  const [notifyCustomer, setNotifyCustomer] = useState(false)
  const [reason, setReason] = useState('')
  const decided = useRef(false)
  // Radix closes the dialog after a button click as well, so only the first answer counts.
  const decide = (decision: FinishOrderDecision | null) => {
    if (decided.current) return
    decided.current = true
    onDecision(decision)
  }
  const { blockers, approvalLimit, safetyDefects } = useLiveOrder(order, openTaskIds)
  const safety = useSafetyAnswer(safetyDefects, order.tasks)
  const lastTask = (order.tasks ?? []).find((task) => task.id === taskId)
  const { estimateOpen, items } = useFinishOpenItems(order, approvalLimit)
  const reasonMissing = estimateOpen && reason.trim() === ''
  const disabledReasonId = confirmDisabledReasonId(blockers.length > 0, reasonMissing, safety.gap)

  return (
    <AlertDialog open onOpenChange={(open) => !open && decide(null)}>
      <AlertDialogContent className='max-h-[90dvh] overflow-y-auto'>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('orderDetail.finishOrder.title', { number: order.order_number })}</AlertDialogTitle>
          <AlertDialogDescription>
            {openTaskIds.length > 1
              ? t('orderDetail.finishOrder.openTasks', { count: openTaskIds.length })
              : t('orderDetail.finishOrder.lastTask', { title: lastTask?.title ?? '' })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className='space-y-3 text-sm' data-testid='finish-order-summary'>
          <FinishTimeSection tasks={order.tasks} />
          <FinishBlockersSection orderId={order.id} blockers={blockers} onNavigate={() => decide(null)} />
          <FinishOpenItems items={items} />
          <OpenFindingsHint order={order} />
          {safety.section}
          {estimateOpen ? <FinishReasonField value={reason} onChange={setReason} /> : null}
          <NotifyCustomerRow order={order} checked={notifyCustomer} onChange={setNotifyCustomer} />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => decide(null)}>{t('orderDetail.cancel')}</AlertDialogCancel>
          <FinishConfirmButton
            disabledReasonId={disabledReasonId}
            onConfirm={() =>
              decide({
                notifyCustomer,
                ...(estimateOpen ? { estimateOverrideReason: reason.trim() } : {}),
                ...(safety.answer ? { safetyDefectAnswer: safety.answer } : {}),
              })
            }
          />
        </AlertDialogFooter>
        <FinishDisabledReason reasonId={disabledReasonId} safetyGap={safety.gap} />
      </AlertDialogContent>
    </AlertDialog>
  )
}
