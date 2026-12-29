import { useEffect, useRef } from 'react'
import { useDiscardConfirm } from '@/hooks/useDiscardConfirm'
import type { PlannerCreatePrefill } from '@/components/workshop/planner/PlannerCreateSheet'

type Input = {
  search: string
  vehicleId: string | undefined
  reportedIssue: string
  appointmentTypeId: string
  payerChanged: boolean
  confirmationChosen: boolean
  noticeTasksChanged: boolean
}

type Params = {
  open: boolean
  prefill: PlannerCreatePrefill | null
  input: Input
  onOpenChange: (open: boolean) => void
}

/**
 * AUT-4127: asks before the create sheet closes on typed input. What a link or a clicked slot fills in is not input.
 * Bay, mechanic, times and bring time are also filled by the sheet itself (order, free-time suggestion), so only a
 * change made through a control counts: wrap their setters in `edit`.
 */
export function usePlannerCreateDiscard({ open, prefill, input, onOpenChange }: Params) {
  const edited = useRef(false)

  useEffect(() => {
    if (!open) edited.current = false
  }, [open])

  const discard = useDiscardConfirm({
    isOpen: open,
    extras: () => [
      {
        ...input,
        vehicleId: input.vehicleId === prefill?.vehicleId ? '' : input.vehicleId,
        edited: edited.current,
      },
      { reportedIssue: prefill?.reportedProblem },
    ],
    onOpenChange,
  })

  function edit<T>(setter: (value: T) => void) {
    return (value: T) => {
      edited.current = true
      setter(value)
    }
  }

  return { ...discard, edit }
}
