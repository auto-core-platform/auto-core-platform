import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useUndoIssueWorkshopPartLine,
} from '@/api/workshop-part-lines'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { Button } from '@/components/ui/button'
import { runPartLineAction } from '../run-part-line-action'
import { partBlockerAction, partBlockerLabel, type PartBlockerLine } from '../part-blockers'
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

/** "Entnehmen" of a staged part, or withdrawing a request that no stock item stands behind. */
export function PartStepButton({ orderId, taskId, line, className = 'min-h-11', size }: { orderId: string; taskId: string; line: PartBlockerLine; className?: string; size?: 'sm' }) {
  const { t } = useTranslation('workshop')
  const issue = useIssueWorkshopPartLine()
  const undoIssue = useUndoIssueWorkshopPartLine()
  const cancel = useCancelWorkshopPartRequest()
  const isIssue = partBlockerAction(line) === 'ISSUE'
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
      aria-label={t(isIssue ? 'partBlockers.issueAria' : 'partBlockers.cancelAria', { label: partBlockerLabel(line) })}
      onClick={() => void run()}
    >
      {t(isIssue ? 'partBlockers.issue' : 'partBlockers.cancel')}
    </Button>
  )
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
          return (
            <li
              key={line.id}
              className='flex flex-wrap items-center justify-between gap-2'
              data-testid={`part-blocker-${line.id}`}
            >
              <span className={inLine ? 'sr-only' : 'min-w-0'}>{t(`partBlockers.state.${action}`, { label })}</span>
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
                {action === 'PICK' ? (
                  <PartPickStep orderId={orderId} onNavigate={onNavigate} inLine={inLine} />
                ) : inLine && action === 'ISSUE' ? null : (
                  <PartStepButton orderId={orderId} taskId={taskId} line={line} {...look} />
                )}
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
