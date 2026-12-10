import { useCallback, useState } from 'react'
import { useSearchParams } from 'react-router-dom'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import {
  NEW_ESTIMATE_PREFILL_PARAMS,
  readNewEstimatePrefill,
  type NewEstimatePrefill,
} from '@/features/workshop/new-estimate-prefill'

/**
 * Open state of "Neuer Kostenvoranschlag". `?action=estimate.create` (Cmd+K, customer, vehicle) opens it once with
 * the customer and vehicle of the link, then leaves the URL; a user without `workshop.estimate.create` gets nothing.
 */
export function useNewEstimateDialog() {
  const access = useAccess()
  const [searchParams, setSearchParams] = useSearchParams()
  const [state, setState] = useState<{ open: boolean; prefill: NewEstimatePrefill }>({ open: false, prefill: {} })
  const canCreate = can(access, 'workshop.estimate.create')

  const onLink = useCallback(() => {
    const prefill = readNewEstimatePrefill(searchParams)
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        NEW_ESTIMATE_PREFILL_PARAMS.forEach((param) => next.delete(param))
        return next
      },
      { replace: true },
    )
    if (canCreate) setState({ open: true, prefill })
  }, [canCreate, searchParams, setSearchParams])
  useActionParamOpen(ENTITY_ACTION_IDS.estimateCreate, onLink)

  return {
    canCreate,
    open: state.open,
    prefill: state.prefill,
    openEmpty: () => setState({ open: true, prefill: {} }),
    onOpenChange: (open: boolean) => setState((prev) => ({ ...prev, open })),
  }
}
