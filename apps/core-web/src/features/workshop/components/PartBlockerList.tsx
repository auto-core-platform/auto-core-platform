import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useReturnStagedWorkshopPartLine,
  useUndoIssueWorkshopPartLine,
} from '@/api/workshop-part-lines'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { runPartLineAction } from '../run-part-line-action'
import { partBlockerAction, partBlockerLabel, type PartBlockerLine } from '../part-blockers'
import { ReturnStagedPartDialog } from './ReturnStagedPartDialog'

interface PartBlockerListProps {
  orderId: string
  taskId: string
  lines: PartBlockerLine[]
  /** Called when a link leaves the page (the hosting dialog closes). */
  onNavigate?: () => void
}

/** Blocking parts of a task, each with its next step: pick (link), issue (entnehmen) or cancel; staged parts can go back to stock. */
export function PartBlockerList({ orderId, taskId, lines, onNavigate }: PartBlockerListProps) {
  const { t } = useTranslation('workshop')
  const issue = useIssueWorkshopPartLine()
  const undoIssue = useUndoIssueWorkshopPartLine()
  const returnStaged = useReturnStagedWorkshopPartLine()
  const cancel = useCancelWorkshopPartRequest()
  const [returnTarget, setReturnTarget] = useState<PartBlockerLine | null>(null)
  const busy = issue.isPending || undoIssue.isPending || returnStaged.isPending || cancel.isPending

  return (
    <>
      <ul className='mt-1 space-y-2' data-testid='part-blocker-list'>
        {lines.map((line) => {
          const action = partBlockerAction(line)
          const label = partBlockerLabel(line)
          return (
            <li
              key={line.id}
              className='flex flex-wrap items-center justify-between gap-2'
              data-testid={`part-blocker-${line.id}`}
            >
              <span className='min-w-0'>{t(`partBlockers.state.${action}`, { label })}</span>
              <div className='flex flex-wrap items-center gap-2'>
                {(line.stagedQty ?? 0) > 0 && (
                  <Button
                    variant='outline'
                    className='min-h-11'
                    disabled={busy}
                    data-action-id={ENTITY_ACTION_IDS.workshopPartLineReturnStaged}
                    aria-label={t('partBlockers.returnToStockAria', { label })}
                    onClick={() => setReturnTarget(line)}
                  >
                    {t('partBlockers.returnToStock')}
                  </Button>
                )}
                {action === 'PICK' ? (
                  <Button asChild variant='outline' className='min-h-11'>
                    <Link to={APP_ROUTE_PATHS.workshopPickList} onClick={onNavigate}>
                      {t('partBlockers.pick')}
                    </Link>
                  </Button>
                ) : (
                  <Button
                    variant='outline'
                    className='min-h-11'
                    disabled={busy}
                    data-action-id={
                      action === 'ISSUE'
                        ? ENTITY_ACTION_IDS.workshopPartLineIssue
                        : ENTITY_ACTION_IDS.workshopPartRequestCancel
                    }
                    aria-label={t(action === 'ISSUE' ? 'partBlockers.issueAria' : 'partBlockers.cancelAria', { label })}
                    onClick={() =>
                      void runPartLineAction(
                        action === 'ISSUE'
                          ? () =>
                              issue.mutateAsync({
                                orderId,
                                taskId,
                                lineItemId: line.id,
                              })
                          : () => cancel.mutateAsync({ lineItemId: line.id }),
                        t(action === 'ISSUE' ? 'partBlockers.issued' : 'partBlockers.cancelled'),
                        t(action === 'ISSUE' ? 'partBlockers.issueFailed' : 'partBlockers.cancelFailed'),
                        action === 'ISSUE'
                          ? {
                              label: t('partBlockers.undo'),
                              run: () => undoIssue.mutateAsync({ orderId, taskId, lineItemId: line.id }),
                              done: t('partBlockers.undone'),
                              failed: t('partBlockers.undoFailed'),
                            }
                          : undefined,
                      )
                    }
                  >
                    {t(action === 'ISSUE' ? 'partBlockers.issue' : 'partBlockers.cancel')}
                  </Button>
                )}
              </div>
            </li>
          )
        })}
      </ul>
      {returnTarget !== null && (
        <ReturnStagedPartDialog
          open
          mode='return'
          line={returnTarget}
          isPending={returnStaged.isPending}
          onClose={() => setReturnTarget(null)}
          onConfirm={async ({ returnLocationId, quantity }) => {
            await runPartLineAction(
              () =>
                returnStaged.mutateAsync({
                  orderId,
                  taskId,
                  lineItemId: returnTarget.id,
                  returnLocationId,
                  quantity,
                }),
              t('partBlockers.returned'),
              t('partBlockers.returnFailed'),
            )
            setReturnTarget(null)
          }}
        />
      )}
    </>
  )
}
