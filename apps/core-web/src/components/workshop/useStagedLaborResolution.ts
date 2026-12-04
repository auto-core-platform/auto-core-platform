import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import { fetchResolvedLaborOperation } from '@/api/labor'
import {
  applyResolvedLabor,
  type LaborResolveContext,
  type ResolvableLaborDraft,
} from './labor-resolution'

type ResolvableDraft = ResolvableLaborDraft & {
  laborOperationId?: string
  isResolving?: boolean
}

interface LaborOperationRef {
  id: string
  standardAw: number
}

/**
 * Resolves the time and rate of a staged labor operation for the order's vehicle and
 * customer, and applies them to the staged draft and quantity. Without both, it does nothing.
 */
export function useStagedLaborResolution<T extends ResolvableDraft>(
  context: LaborResolveContext | undefined,
  stagedOperationId: string | undefined,
  setStaged: Dispatch<SetStateAction<T | null>>,
  setQty: Dispatch<SetStateAction<string>>,
) {
  const stagedIdRef = useRef(stagedOperationId)
  useEffect(() => {
    stagedIdRef.current = stagedOperationId
  }, [stagedOperationId])
  return async function resolveStagedLabor(operation: LaborOperationRef) {
    const { vehicleId, customerId } = context ?? {}
    if (!vehicleId || !customerId) return
    setStaged((draft) => (draft ? { ...draft, isResolving: true } : draft))
    const resolved = await fetchResolvedLaborOperation(operation.id, vehicleId, customerId)
    setStaged((draft) => {
      if (draft?.laborOperationId !== operation.id) return draft
      return { ...(resolved ? applyResolvedLabor(draft, resolved) : draft), isResolving: false }
    })
    if (!resolved || stagedIdRef.current !== operation.id) return
    setQty((qty) => (qty === String(operation.standardAw) ? String(resolved.standardAw) : qty))
  }
}
