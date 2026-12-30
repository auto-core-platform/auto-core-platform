import { useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { quotePublicEstimateSelection } from '@/api/public-estimate-approvals'
import type { PublicEstimateSelection, PublicEstimateView } from '@/api/public-estimate-approvals'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatCurrency, formatNumber } from '@/lib/format'

export const formatQuantity = (value: string | number) => formatNumber(Number(value), { maximumFractionDigits: 3 })

type Line = PublicEstimateView['lines'][number]
type TaskChoice = NonNullable<PublicEstimateView['tasks']>[number]

export interface EstimateSelectionState {
  declinedKeys: string[]
  lines: Line[]
  totals: PublicEstimateView['totals']
  /** Only an open estimate with several tasks can be split. */
  selectable: boolean
  nothingSelected: boolean
  pending: boolean
  error: string | null
  toggle: (key: string, included: boolean) => void
}

/**
 * The tasks the customer left ticked, with the server's amounts for them. A failed quote undoes the tick, so the
 * shown total always belongs to the shown boxes.
 */
export function useEstimateSelection(
  token: string,
  view: PublicEstimateView,
  describeError: (error: unknown) => string,
): EstimateSelectionState {
  const taskCount = view.tasks?.length ?? 0
  const [declinedKeys, setDeclinedKeys] = useState<string[]>(view.declined_task_keys ?? [])
  const [quote, setQuote] = useState<PublicEstimateSelection | null>(null)
  const [pending, setPending] = useState(false)
  // The failed call is kept, not its text, so the message follows a language switch.
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null)
  const latest = useRef(0)
  /** The last ticks whose amounts are known: what a failed quote goes back to. */
  const settled = useRef<{ keys: string[]; quote: PublicEstimateSelection | null }>({ keys: declinedKeys, quote: null })
  const nothingSelected = taskCount > 0 && declinedKeys.length === taskCount

  const toggle = (key: string, included: boolean) => {
    const next = included ? declinedKeys.filter((entry) => entry !== key) : [...declinedKeys, key]
    const request = ++latest.current
    setDeclinedKeys(next)
    setFailure(null)
    const needsQuote = next.length > 0 && next.length < taskCount
    setPending(needsQuote)
    if (!needsQuote) {
      settled.current = { keys: next, quote: null }
      setQuote(null)
      return
    }
    quotePublicEstimateSelection(token, next).then(
      (result) => {
        if (request !== latest.current) return
        settled.current = { keys: next, quote: result }
        setQuote(result)
        setPending(false)
      },
      (cause: unknown) => {
        if (request !== latest.current) return
        setDeclinedKeys(settled.current.keys)
        setQuote(settled.current.quote)
        setPending(false)
        setFailure({ cause })
      },
    )
  }

  return {
    declinedKeys,
    lines: quote?.lines ?? view.lines,
    totals: quote?.totals ?? view.totals,
    selectable: !view.decision && view.online_order_available !== false && taskCount > 1,
    nothingSelected,
    pending,
    error: failure ? describeError(failure.cause) : null,
    toggle,
  }
}

/** What the selection still needs before the estimate can be accepted. */
export function selectionBlocker(t: TFunction<'workshop'>, selection: EstimateSelectionState): string | null {
  if (selection.nothingSelected) return t('publicEstimateApproval.missingSelection')
  return selection.pending ? t('publicEstimateApproval.missingQuote') : null
}

export function declinedTitles(view: PublicEstimateView, declinedKeys: string[]): string[] {
  return (view.tasks ?? []).filter((task) => declinedKeys.includes(task.key)).map((task) => task.title)
}

function LineDiscount({ percent, amount }: { percent?: string; amount?: string }) {
  const { t } = useTranslation('workshop')
  if (!amount) return null
  const money = formatCurrency(Number(amount))
  return (
    <p className='text-xs font-medium text-emerald-700'>
      {percent
        ? t('publicEstimateApproval.lineDiscountPercent', { percent: formatQuantity(percent), amount: money })
        : t('publicEstimateApproval.lineDiscountAmount', { amount: money })}
    </p>
  )
}

function LineRow({ line, showGross, declined }: { line: Line; showGross: boolean; declined: boolean }) {
  const { t } = useTranslation('workshop')
  const quantity = () => {
    if (line.is_fixed_price && !line.is_free_of_charge) {
      const label = Number(line.unit_price) === 0 ? 'publicEstimateApproval.lineFreeOfCharge' : 'publicEstimateApproval.lineFixedPrice'
      return `${formatQuantity(line.quantity)} (${t(label)})`
    }
    return line.type === 'LABOR'
      ? `${formatQuantity(line.quantity)} ${t('publicEstimateApproval.hoursUnit')}`
      : formatQuantity(line.quantity)
  }
  return (
    <div className={`flex items-start justify-between gap-3 text-sm ${declined ? 'text-slate-500 line-through' : ''}`}>
      <div className='min-w-0'>
        <p className='break-words font-medium'>{line.description}</p>
        <p className='text-xs text-slate-500'>
          {showGross || line.is_free_of_charge
            ? quantity()
            : `${quantity()} × ${formatCurrency(Number(line.unit_price))} ${t('publicEstimateApproval.net')}`}
        </p>
        <LineDiscount percent={line.discount_percent} amount={line.discount_amount} />
      </div>
      <span className='shrink-0 tabular-nums'>
        {line.is_free_of_charge ? t('publicEstimateApproval.lineFree') : formatCurrency(Number(showGross ? line.gross : line.net))}
      </span>
    </div>
  )
}

/** One task with its parts and labour: the whole header row is the tap target that keeps or drops it. */
function TaskBlock({
  task,
  lines,
  showGross,
  selection,
}: {
  task: TaskChoice
  lines: Line[]
  showGross: boolean
  selection: EstimateSelectionState
}) {
  const { t } = useTranslation('workshop')
  const declined = selection.declinedKeys.includes(task.key)
  const id = `estimate-task-${task.key}`
  const state = task.mandatory ? t('publicEstimateApproval.taskMandatory') : declined ? t('publicEstimateApproval.taskDeclined') : null
  return (
    <li className='space-y-2 p-3' data-testid={id}>
      <Label htmlFor={id} className='flex min-h-11 items-center gap-3 font-semibold leading-snug'>
        {selection.selectable && (
          <Checkbox
            id={id}
            className='h-6 w-6'
            checked={!declined}
            disabled={task.mandatory}
            onCheckedChange={(value) => selection.toggle(task.key, value === true)}
          />
        )}
        <span className='min-w-0 flex-1 break-words'>{task.title}</span>
        {state && <span className='shrink-0 text-xs font-medium text-slate-600'>{state}</span>}
      </Label>
      {lines.map((line, index) => (
        <LineRow key={`${line.item_no}-${index}`} line={line} showGross={showGross} declined={declined} />
      ))}
    </li>
  )
}

/** The positions: grouped by task when the estimate can be or was split, else as one flat list. */
export function EstimateLines({ view, selection }: { view: PublicEstimateView; selection: EstimateSelectionState }) {
  const { t } = useTranslation('workshop')
  const showGross = view.document.price_display === 'GROSS'
  const grouped = selection.selectable || selection.declinedKeys.length > 0
  const tasks = grouped ? (view.tasks ?? []) : []
  const loose = grouped ? selection.lines.filter((line) => !line.task_key) : selection.lines
  return (
    <div className='space-y-2'>
      {selection.selectable && <p className='text-sm text-slate-600'>{t('publicEstimateApproval.chooseHint')}</p>}
      <ul
        className='divide-y rounded-md border bg-white'
        aria-label={t(grouped ? 'publicEstimateApproval.tasksAria' : 'publicEstimateApproval.lineItemsAria')}
      >
        {tasks.map((task) => (
          <TaskBlock
            key={task.key}
            task={task}
            lines={selection.lines.filter((line) => line.task_key === task.key)}
            showGross={showGross}
            selection={selection}
          />
        ))}
        {loose.map((line, index) => (
          <li key={`${line.item_no}-${index}`} className='p-3'>
            <LineRow line={line} showGross={showGross} declined={false} />
          </li>
        ))}
      </ul>
      {selection.error && (
        <Alert variant='destructive' role='alert'>
          <AlertDescription>{selection.error}</AlertDescription>
        </Alert>
      )}
    </div>
  )
}
