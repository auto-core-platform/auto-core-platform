import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import type { WorkshopTask } from '@/api/types'
import { mechanicFindingAnchorId, orderFindingsQuery } from '@/components/workshop/MechanicFindingAdvisorPanel'
import { FOCUS_TASK_PARAM } from '@/features/workshop/new-estimate-prefill'

type Props = { workshopOrderId: string; task: WorkshopTask }

/**
 * AUT-4825: on a task that was created from an accepted finding, the link back to it. The order page already loads the
 * findings for the members who may see them, so this only reads that list and never sends a request.
 */
export function TaskFindingNote({ workshopOrderId, task }: Props) {
  const { data } = useQuery({ ...orderFindingsQuery(workshopOrderId), enabled: false })
  const finding = (data?.data ?? []).find((entry) => entry.created_task_id === task.id)
  return finding ? <FindingLink proposalId={finding.proposal_id} /> : null
}

function FindingLink({ proposalId }: { proposalId: string }) {
  const { t } = useTranslation('workshop')
  const { search } = useLocation()
  // Without the focus param: a locked task would keep it for a while and scroll here a second time.
  const params = new URLSearchParams(search)
  params.delete(FOCUS_TASK_PARAM)
  return (
    <Link
      to={{ search: params.toString(), hash: `#${mechanicFindingAnchorId(proposalId)}` }}
      className='inline-flex min-h-11 items-center text-sm font-medium text-primary underline-offset-2 hover:underline'
    >
      {t('taskList.fromFinding')}
    </Link>
  )
}
