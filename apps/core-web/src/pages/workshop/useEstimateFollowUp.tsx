import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { EstimateNoCallsSection } from '@/pages/workshop/EstimateNoCallsSection'
import { useAccess } from '@/access/use-access'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import { canFollowUpEstimate } from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { EstimateActionRecord } from '@/features/actions/estimate-row-actions'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'

type FollowUpTarget = Pick<EstimateActionRecord, 'version_id' | 'estimate_number'>

/**
 * Follow-up dialog of the estimates list: opened by the row button, the row menu or Cmd+K
 * (`?action=estimate.followUp&version=<id>&number=<no>`, which leaves the URL once handled).
 */
export function useEstimateFollowUp() {
  const access = useAccess()
  const canFollowUp = canFollowUpEstimate(access)
  const [target, setTarget] = useState<FollowUpTarget | null>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  const version = searchParams.get('version')
  const number = searchParams.get('number')

  const dispatch = useCallback(
    (actionId: string) => {
      if (actionId !== ENTITY_ACTION_IDS.estimateFollowUp && actionId !== ENTITY_ACTION_IDS.estimateNoCalls) return false
      if (!access.ready) return false
      if (canFollowUp && version) setTarget({ version_id: version, estimate_number: number ?? '' })
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          next.delete('version')
          next.delete('number')
          return next
        },
        { replace: true },
      )
      return true
    },
    [access.ready, canFollowUp, version, number, setSearchParams],
  )
  useActionParamDispatch(dispatch)

  const dialog = target ? (
    <FollowUpDialog
      subjectType="ESTIMATE_VERSION"
      subjectId={target.version_id}
      caseLabel={target.estimate_number}
      open
      extra={<EstimateNoCallsSection versionId={target.version_id} onBlocked={() => setTarget(null)} />}
      onOpenChange={(open) => {
        if (!open) setTarget(null)
      }}
    />
  ) : null
  return { canFollowUp, openFollowUp: setTarget, dialog }
}
