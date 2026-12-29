import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { workshopOrderDetailQueryOptions } from '@/api/workshop'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useUndoIssueWorkshopPartLine,
} from '@/api/workshop-part-lines'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { formatQuantityLocalized } from '@/lib/format'
import { useUnitLabel } from '@/lib/inventory-unit'
import { runPartLineAction } from '../run-part-line-action'
import { partBlockerAction, partBlockerLabel, type PartBlockerLine } from '../part-blockers'
import { partReadyQuantity } from '../part-ready-quantity'
import { PartPickStep } from './PartPickStep'
import { ReturnStagedLineDialog } from './ReturnStagedLineDialog'

interface PartBlockerListProps {
  orderId: string
  taskId: string
  lines: PartBlockerLine[]
  /** Called when a link leaves the page (the hosting dialog closes). */
  onNavigate?: () => void
  /** Below the part's own line: name, state and "Entnehmen" are already there, so only the other steps, in the size of the line. */
  inLine?: boolean
}

/** AUT-4106: how much of a partly staged line lies ready, and in which tote. */
function PartReadyNote({ orderId, line }: { orderId: string; line: PartBlockerLine }) {
  const { t, i18n } = useTranslation('workshop')
  const { data: order } = useQuery(workshopOrderDetailQueryOptions(orderId))
  const quantity = partReadyQuantity(line)
  if (!quantity?.partial) return null
  const counts = {
    ready: formatQuantityLocalized(quantity.ready, i18n.language),
    open: formatQuantityLocalized(quantity.open, i18n.language),
    code: order?.stagingToteCode,
  }
  return (
    <span className='w-full text-sm font-medium text-success'>
      {counts.code ? t('partBlockers.partReadyTote', counts) : t('partBlockers.partReady', counts)}
    </span>
  )
}

/** What the step button says: issuing (with the quantity while only a part lies ready, AUT-4106) or cancelling. */
function usePartStepText(line: PartBlockerLine) {
  const { t, i18n } = useTranslation('workshop')
  const unitLabel = useUnitLabel()
  const label = partBlockerLabel(line)
  const quantity = partReadyQuantity(line)
  if (quantity?.partial) {
    const qty = `${formatQuantityLocalized(quantity.ready, i18n.language)} ${unitLabel(line.unit)}`.trim()
    return { isIssue: true, text: t('partBlockers.issueQty', { qty }), ariaLabel: t('partBlockers.issueQtyAria', { qty, label }) }
  }
  if (quantity || partBlockerAction(line) === 'ISSUE') {
    return { isIssue: true, text: t('partBlockers.issue'), ariaLabel: t('partBlockers.issueAria', { label }) }
  }
  return { isIssue: false, text: t('partBlockers.cancel'), ariaLabel: t('partBlockers.cancelAria', { label }) }
}

/** "Entnehmen" of a staged part (also of a partly staged one, with its quantity), or withdrawing a request that no stock item stands behind. */
export function PartStepButton({ orderId, taskId, line, className = 'min-h-11', size }: { orderId: string; taskId: string; line: PartBlockerLine; className?: string; size?: 'sm' }) {
  const { t } = useTranslation('workshop')
  const { isIssue, text, ariaLabel } = usePartStepText(line)
  const issue = useIssueWorkshopPartLine()
  const undoIssue = useUndoIssueWorkshopPartLine()
  const cancel = useCancelWorkshopPartRequest()
  const target = { orderId, taskId, lineItemId: line.id }

  const run = () =>
    isIssue
      ? runPartLineAction(() => issue.mutateAsync(target), t('partBlockers.issued'), t('partBlockers.issueFailed'), {
          label: t('partBlockers.undo'),
          run: () => undoIssue.mutateAsync(target),
          done: t('partBlockers.undone'),
          failed: t('partBlockers.undoFailed'),
        })
      : runPartLineAction(() => cancel.mutateAsync({ lineItemId: line.id }), t('partBlockers.cancelled'), t('partBlockers.cancelFailed'))

  return (
    <Button
      type='button'
      variant='outline'
      size={size}
      className={className}
      disabled={issue.isPending || undoIssue.isPending || cancel.isPending}
      data-action-id={isIssue ? ENTITY_ACTION_IDS.workshopPartLineIssue : ENTITY_ACTION_IDS.workshopPartRequestCancel}
      aria-label={ariaLabel}
      onClick={() => void run()}
    >
      {text}
    </Button>
  )
}

type PartNextStepProps = Pick<PartBlockerListProps, 'orderId' | 'taskId' | 'onNavigate'> & {
  line: PartBlockerLine
  partial: boolean
  inLine: boolean
  look: { size?: 'sm'; className: string }
}

/** Picking, issuing or cancelling; a partly staged line offers issuing what is ready and picking the rest (AUT-4106). */
function PartNextStep({ orderId, taskId, line, partial, inLine, look, onNavigate }: PartNextStepProps) {
  const action = partBlockerAction(line)
  const button = <PartStepButton orderId={orderId} taskId={taskId} line={line} {...look} />
  if (action === 'PICK') {
    return (
      <>
        {partial && button}
        <PartPickStep orderId={orderId} onNavigate={onNavigate} inLine={inLine} />
      </>
    )
  }
  // In the line itself "Entnehmen" already stands next to the part.
  return inLine && action === 'ISSUE' ? null : button
}

/** Blocking parts of a task, each with its next step: pick (link), issue (entnehmen) or cancel; staged parts can go back to stock. */
export function PartBlockerList({ orderId, taskId, lines, onNavigate, inLine = false }: PartBlockerListProps) {
  const { t } = useTranslation('workshop')
  const look = inLine ? ({ size: 'sm', className: SIDE_ACTION } as const) : ({ className: 'min-h-11' } as const)
  const [returnTarget, setReturnTarget] = useState<PartBlockerLine | null>(null)

  return (
    <>
      <ul className={inLine ? undefined : 'mt-1 space-y-2'} data-testid='part-blocker-list'>
        {lines.map((line) => {
          const action = partBlockerAction(line)
          const label = partBlockerLabel(line)
          const partial = action === 'PICK' && partReadyQuantity(line)?.partial === true
          return (
            <li
              key={line.id}
              className='flex flex-wrap items-center justify-between gap-2'
              data-testid={`part-blocker-${line.id}`}
            >
              <span className={inLine ? 'sr-only' : 'min-w-0'}>{t(`partBlockers.state.${partial ? 'PARTIAL' : action}`, { label })}</span>
              <PartReadyNote orderId={orderId} line={line} />
              <div className='flex flex-wrap items-center gap-2'>
                {(line.stagedQty ?? 0) > 0 && (
                  <Button
                    variant='outline'
                    {...look}
                    data-action-id={ENTITY_ACTION_IDS.workshopPartLineReturnStaged}
                    aria-label={t('partBlockers.returnToStockAria', { label })}
                    onClick={() => setReturnTarget(line)}
                  >
                    {t('partBlockers.returnToStock')}
                  </Button>
                )}
                <PartNextStep orderId={orderId} taskId={taskId} line={line} partial={partial} inLine={inLine} look={look} onNavigate={onNavigate} />
              </div>
            </li>
          )
        })}
      </ul>
      {returnTarget !== null && (
        <ReturnStagedLineDialog
          orderId={orderId}
          taskId={taskId}
          line={returnTarget}
          onClose={() => setReturnTarget(null)}
        />
      )}
    </>
  )
}
