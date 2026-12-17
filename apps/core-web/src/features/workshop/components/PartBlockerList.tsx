import { Boxes } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import {
  useCancelWorkshopPartRequest,
  useIssueWorkshopPartLine,
  useUndoIssueWorkshopPartLine,
} from '@/api/workshop-part-lines'
import { useWorkshopOrder } from '@/api/workshop'
import { useWorkshopStagingTotes } from '@/api/workshop-staging-totes'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { runPartLineAction } from '../run-part-line-action'
import { partBlockerAction, partBlockerLabel, type PartBlockerLine } from '../part-blockers'

interface PartBlockerListProps {
  orderId: string
  taskId: string
  lines: PartBlockerLine[]
  /** Called when a link leaves the page (the hosting dialog closes). */
  onNavigate?: () => void
}

/** Blocking parts of a task, each with its next step: pick (link), issue (entnehmen) or cancel the request. */
export function PartBlockerList({ orderId, taskId, lines, onNavigate }: PartBlockerListProps) {
  const { t } = useTranslation('workshop')
  const issue = useIssueWorkshopPartLine()
  const undoIssue = useUndoIssueWorkshopPartLine()
  const cancel = useCancelWorkshopPartRequest()
  const busy = issue.isPending || undoIssue.isPending || cancel.isPending
  // Staged parts name the tote they wait in, so the mechanic knows where to take them from.
  const hasStaged = lines.some((line) => partBlockerAction(line) === 'ISSUE')
  const { data: order } = useWorkshopOrder(hasStaged ? orderId : '')
  const stagingLocationId = order?.stagingLocationId ?? null
  const { data: totes } = useWorkshopStagingTotes(orderId, hasStaged && !!stagingLocationId)
  const toteCode = totes?.totes.find((tote) => tote.id === stagingLocationId)?.code ?? null

  return (
    <ul className='mt-1 space-y-2' data-testid='part-blocker-list' data-tour='order-parts-status'>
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
            <div className='flex items-center gap-2'>
              {action === 'ISSUE' && toteCode ? (
                <Badge
                  variant='outline'
                  className='min-h-11 shrink-0 gap-1 whitespace-nowrap px-2 font-mono'
                  data-testid='part-blocker-tote'
                >
                  <Boxes aria-hidden='true' className='h-4 w-4 text-muted-foreground' />
                  <span className='sr-only'>{t('partBlockers.tote')}</span>
                  {toteCode}
                </Badge>
              ) : null}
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
  )
}
