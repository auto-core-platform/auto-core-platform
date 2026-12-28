import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { useEstimateDraftDialogs } from '@/components/workshop/use-estimate-draft-dialogs'
import { canDiscardEstimate } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { canManageWorkshopEstimates } from '@/features/workshop/workshop-estimate-permissions'

/** Draft dialogs of the estimates list: row menu, or Cmd+K via `?action=<id>&version=<id>&number=<no>`. */
export function useEstimateDraftActions() {
  const access = useAccess()
  const { openDiscard, openCopy, dialogs } = useEstimateDraftDialogs()
  const [searchParams] = useSearchParams()
  const version = searchParams.get('version')
  const number = searchParams.get('number')

  const dispatch = useCallback(
    (actionId: string) => {
      const isDiscard = actionId === ENTITY_ACTION_IDS.estimateDiscard
      if (!isDiscard && actionId !== ENTITY_ACTION_IDS.estimateCopy) return false
      if (!access.ready) return false
      const allowed = isDiscard ? canDiscardEstimate(access) : canManageWorkshopEstimates(access)
      if (allowed && version) {
        const open = isDiscard ? openDiscard : openCopy
        open({ version_id: version, estimate_number: number ?? '' })
      }
      return (params: URLSearchParams) => {
        params.delete('version')
        params.delete('number')
      }
    },
    [access, version, number, openDiscard, openCopy],
  )
  useActionParamDispatch(dispatch)

  return { openDiscard, openCopy, dialogs }
}
