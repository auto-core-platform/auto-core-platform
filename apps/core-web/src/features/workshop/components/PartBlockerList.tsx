import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useCancelWorkshopPartRequest, useIssueWorkshopPartLine } from '@/api/workshop-part-lines'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/error-utils'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { partBlockerAction, partBlockerLabel, type PartBlockerLine } from '../part-blockers'

/** Button-only action of the order line (no palette entry), so it is not part of the entity action registry. */
const PART_LINE_ISSUE_ACTION_ID = 'workshopPartLine.issue'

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
  const cancel = useCancelWorkshopPartRequest()
  const busy = issue.isPending || cancel.isPending

  const run = async (action: () => Promise<unknown>, success: string, failed: string) => {
    try {
      await action()
      toast.success(success)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, failed))
    }
  }

  return (
    <ul className='mt-1 space-y-2' data-testid='part-blocker-list'>
      {lines.map((line) => {
        const action = partBlockerAction(line)
        const label = partBlockerLabel(line)
        return (
          <li key={line.id} className='flex flex-wrap items-center justify-between gap-2' data-testid={`part-blocker-${line.id}`}>
            <span className='min-w-0'>{t(`partBlockers.state.${action}`, { label })}</span>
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
                data-action-id={action === 'ISSUE' ? PART_LINE_ISSUE_ACTION_ID : ENTITY_ACTION_IDS.workshopPartRequestCancel}
                aria-label={t(action === 'ISSUE' ? 'partBlockers.issueAria' : 'partBlockers.cancelAria', { label })}
                onClick={() =>
                  void run(
                    action === 'ISSUE'
                      ? () => issue.mutateAsync({ orderId, taskId, lineItemId: line.id })
                      : () => cancel.mutateAsync({ lineItemId: line.id }),
                    t(action === 'ISSUE' ? 'partBlockers.issued' : 'partBlockers.cancelled'),
                    t(action === 'ISSUE' ? 'partBlockers.issueFailed' : 'partBlockers.cancelFailed'),
                  )
                }
              >
                {t(action === 'ISSUE' ? 'partBlockers.issue' : 'partBlockers.cancel')}
              </Button>
            )}
          </li>
        )
      })}
    </ul>
  )
}
