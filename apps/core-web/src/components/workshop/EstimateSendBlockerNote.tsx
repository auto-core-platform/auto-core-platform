import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import type { WorkshopOrder } from '@/api/types'
import type { WorkshopEstimate } from '@/api/workshop-estimates'
import { Button } from '@/components/ui/button'
import { stripLeadingNoBrand } from '@/lib/part-line-text'

type Blocker = WorkshopEstimate['customer_send_blockers'][number]

export interface SendBlockers {
  blockers: Blocker[]
  /** With the order's tasks each named line is a jump to it; without them the lines are only named. */
  tasks?: WorkshopOrder['tasks']
}

const SHOWN = 3
const ENTRY = 'h-auto min-h-11 justify-start whitespace-normal px-0 text-left [overflow-wrap:anywhere]'

/** The address that opens the task and the line (AUT-4400); a missing price also names its field. */
function lineSearch(search: string, taskId: string, blocker: Blocker): string {
  const params = new URLSearchParams(search)
  params.set('task', taskId)
  params.set('line', blocker.source_line_id)
  if (blocker.code === 'ZERO_UNIT_PRICE') params.set('field', 'price')
  else params.delete('field')
  return `?${params.toString()}`
}

function BlockerEntry({ blocker, tasks }: { blocker: Blocker; tasks: SendBlockers['tasks'] }) {
  const { t } = useTranslation('workshop')
  const { search } = useLocation()
  const name = stripLeadingNoBrand(blocker.description) || blocker.item_no
  const label =
    blocker.code === 'ZERO_UNIT_PRICE'
      ? t('estimateCard.blockerZeroPrice', { name })
      : t('estimateCard.blockerFitment', { name })
  const task = tasks?.find((entry) => entry.lineItems?.some((line) => line.id === blocker.source_line_id))
  if (!task) return <span className='[overflow-wrap:anywhere]'>{label}</span>
  return (
    <Button asChild variant='link' className={ENTRY}>
      <Link to={{ search: lineSearch(search, task.id, blocker) }} replace>
        {label}
      </Link>
    </Button>
  )
}

/** AUT-4774: the lines that keep the estimate from being sent, each with its reason. */
export function EstimateSendBlockerNote({ blockers, tasks, testId }: SendBlockers & { testId: string }) {
  const { t } = useTranslation('workshop')
  const [all, setAll] = useState(false)
  if (blockers.length === 0) return null
  const shown = all ? blockers : blockers.slice(0, SHOWN)
  const hidden = blockers.length - shown.length
  return (
    <div className='min-w-0 text-sm' data-testid={testId}>
      <p className='font-medium text-warning'>{t('estimateCard.sendBlocked')}</p>
      <ul>
        {shown.map((blocker) => (
          <li key={blocker.source_line_id}>
            <BlockerEntry blocker={blocker} tasks={tasks} />
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <Button type='button' variant='link' className={ENTRY} onClick={() => setAll(true)} data-action-exempt='ui-state'>
          {t('estimateCard.blockerMore', { count: hidden })}
        </Button>
      )}
    </div>
  )
}
